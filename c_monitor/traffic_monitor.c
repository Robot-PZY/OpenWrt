/*
 * traffic_monitor.c
 * 基于 libpcap 的流量监控程序
 *
 * 功能：
 *   1. 使用 libpcap 捕获指定网卡（默认 br-lan）的 IP 数据包
 *   2. 解析每个数据包的源 IP、目的 IP 和数据包长度
 *   3. 按 (源IP, 目的IP) 对统计累计流量、峰值流量（字节/秒）、平均流量
 *   4. 每隔 UPDATE_INTERVAL 秒将统计结果写入 JSON 文件
 *   5. 同时在命令行实时打印流量信息
 *
 * 编译方式（在 Linux x86_64 环境下）：
 *   gcc -Wall -o traffic_monitor traffic_monitor.c -lpcap -lpthread
 *
 * 运行方式：
 *   ./traffic_monitor [网络接口] [输出文件路径]
 *   默认接口: br-lan
 *   默认输出: ../data/traffic.json
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <signal.h>
#include <time.h>
#include <pthread.h>
#include <sys/types.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <netinet/ip.h>
#include <arpa/inet.h>
#include <pcap.h>

/* ======================== 宏定义 ======================== */

#define MAX_RECORDS     1024        /* 最大记录条数 */
#define UPDATE_INTERVAL 2           /* JSON 写入间隔（秒） */
#define SNAP_LEN        65535       /* 抓包最大长度 */
#define ETH_HEADER_LEN  14          /* 以太网头部长度 */

/* ======================== 数据结构 ======================== */

/* 流量统计记录：每一对 (src_ip, dst_ip) 对应一条记录 */
typedef struct {
    char src_ip[16];        /* 源 IP 地址字符串 */
    char dst_ip[16];        /* 目的 IP 地址字符串 */
    unsigned long long total_bytes;     /* 累计流量（字节） */
    unsigned long long peak_rate;       /* 峰值速率（字节/秒） */
    unsigned long long interval_bytes;  /* 当前间隔内的字节数 */
    time_t first_seen;      /* 首次发现时间 */
} TrafficRecord;

/* ======================== 全局变量 ======================== */

static TrafficRecord g_records[MAX_RECORDS];
static int g_record_count = 0;
static pthread_mutex_t g_mutex = PTHREAD_MUTEX_INITIALIZER;

static volatile int g_running = 1;          /* 运行标志 */
static const char *g_output_file = NULL;    /* JSON 输出文件路径 */
static time_t g_start_time;                 /* 程序启动时间 */

/* ======================== 函数声明 ======================== */

static void signal_handler(int sig);
static int find_or_create_record(const char *src_ip, const char *dst_ip);
static void packet_handler(u_char *user, const struct pcap_pkthdr *header, const u_char *packet);
static void write_json_file(void);
static void print_console(void);
static void *writer_thread_func(void *arg);

/* ======================== 信号处理 ======================== */

/* 捕获 Ctrl+C 信号，优雅退出 */
static void signal_handler(int sig) {
    (void)sig;
    g_running = 0;
}

/* ======================== 记录管理 ======================== */

/*
 * 在 g_records 中查找匹配的 (src_ip, dst_ip) 记录
 * 如果找到则返回索引；如果未找到则新建一条记录并返回索引
 * 如果记录已满则返回 -1
 */
static int find_or_create_record(const char *src_ip, const char *dst_ip) {
    int i;

    /* 查找已有记录 */
    for (i = 0; i < g_record_count; i++) {
        if (strcmp(g_records[i].src_ip, src_ip) == 0 &&
            strcmp(g_records[i].dst_ip, dst_ip) == 0) {
            return i;
        }
    }

    /* 新建记录 */
    if (g_record_count >= MAX_RECORDS) {
        return -1;
    }

    i = g_record_count;
    strncpy(g_records[i].src_ip, src_ip, sizeof(g_records[i].src_ip) - 1);
    g_records[i].src_ip[sizeof(g_records[i].src_ip) - 1] = '\0';
    strncpy(g_records[i].dst_ip, dst_ip, sizeof(g_records[i].dst_ip) - 1);
    g_records[i].dst_ip[sizeof(g_records[i].dst_ip) - 1] = '\0';
    g_records[i].total_bytes = 0;
    g_records[i].peak_rate = 0;
    g_records[i].interval_bytes = 0;
    g_records[i].first_seen = time(NULL);
    g_record_count++;

    return i;
}

/* ======================== 数据包处理 ======================== */

/*
 * libpcap 回调函数：每捕获一个数据包时调用
 * 解析以太网帧中的 IP 数据包，提取源/目的 IP 和数据包长度
 */
static void packet_handler(u_char *user, const struct pcap_pkthdr *header, const u_char *packet) {
    struct ip *ip_hdr;
    char src_ip[16], dst_ip[16];
    int idx;
    unsigned int ip_len;

    (void)user;

    /* 至少需要以太网头部 + IP 头部最小长度 */
    if (header->caplen < ETH_HEADER_LEN + 20) {
        return;
    }

    /* 检查以太网帧类型是否为 IPv4（0x0800） */
    if (packet[12] != 0x08 || packet[13] != 0x00) {
        return;
    }

    /* 跳过以太网头部，定位 IP 头部 */
    ip_hdr = (struct ip *)(packet + ETH_HEADER_LEN);

    /* 仅处理 IPv4 */
    if (ip_hdr->ip_v != 4) {
        return;
    }

    /* 提取源 IP 和目的 IP */
    inet_ntop(AF_INET, &ip_hdr->ip_src, src_ip, sizeof(src_ip));
    inet_ntop(AF_INET, &ip_hdr->ip_dst, dst_ip, sizeof(dst_ip));

    /* 获取 IP 数据包总长度（网络字节序转主机字节序） */
    ip_len = ntohs(ip_hdr->ip_len);

    /* 加锁更新统计记录 */
    pthread_mutex_lock(&g_mutex);

    idx = find_or_create_record(src_ip, dst_ip);
    if (idx >= 0) {
        g_records[idx].total_bytes += ip_len;
        g_records[idx].interval_bytes += ip_len;
    }

    pthread_mutex_unlock(&g_mutex);
}

/* ======================== JSON 文件写入 ======================== */

/*
 * 将当前统计结果写入 JSON 文件
 * 格式示例：
 * {
 *   "timestamp": "2026-06-15 16:30:00",
 *   "records": [
 *     {
 *       "src_ip": "192.168.1.2",
 *       "dst_ip": "192.168.1.1",
 *       "total_bytes": 20480,
 *       "peak_rate": 4096,
 *       "avg_rate": 1024
 *     }
 *   ]
 * }
 */
static void write_json_file(void) {
    FILE *fp;
    int i;
    time_t now;
    struct tm *tm_info;
    char time_buf[32];
    unsigned long long elapsed;
    unsigned long long avg_rate;

    if (g_output_file == NULL) {
        return;
    }

    fp = fopen(g_output_file, "w");
    if (fp == NULL) {
        fprintf(stderr, "[错误] 无法写入文件: %s\n", g_output_file);
        return;
    }

    /* 生成时间戳 */
    now = time(NULL);
    tm_info = localtime(&now);
    strftime(time_buf, sizeof(time_buf), "%Y-%m-%d %H:%M:%S", tm_info);

    /* 写入 JSON 头部 */
    fprintf(fp, "{\n");
    fprintf(fp, "  \"timestamp\": \"%s\",\n", time_buf);
    fprintf(fp, "  \"records\": [\n");

    /* 写入每条记录 */
    pthread_mutex_lock(&g_mutex);

    for (i = 0; i < g_record_count; i++) {
        /* 计算平均速率：累计流量 / 经过的秒数 */
        elapsed = (unsigned long long)(now - g_records[i].first_seen);
        if (elapsed > 0) {
            avg_rate = g_records[i].total_bytes / elapsed;
        } else {
            avg_rate = 0;
        }

        fprintf(fp, "    {\n");
        fprintf(fp, "      \"src_ip\": \"%s\",\n", g_records[i].src_ip);
        fprintf(fp, "      \"dst_ip\": \"%s\",\n", g_records[i].dst_ip);
        fprintf(fp, "      \"total_bytes\": %llu,\n", g_records[i].total_bytes);
        fprintf(fp, "      \"peak_rate\": %llu,\n", g_records[i].peak_rate);
        fprintf(fp, "      \"avg_rate\": %llu\n", avg_rate);
        fprintf(fp, "    }%s\n", (i < g_record_count - 1) ? "," : "");
    }

    pthread_mutex_unlock(&g_mutex);

    /* 写入 JSON 尾部 */
    fprintf(fp, "  ]\n");
    fprintf(fp, "}\n");

    fclose(fp);
}

/* ======================== 命令行输出 ======================== */

/* 在终端打印当前流量统计表格 */
static void print_console(void) {
    int i;
    time_t now;
    unsigned long long elapsed, avg_rate;

    now = time(NULL);

    printf("\n");
    printf("=====================================================================================\n");
    printf("  %-18s %-18s %15s %15s %15s\n", "源IP", "目的IP", "累计流量(B)", "峰值速率(B/s)", "平均速率(B/s)");
    printf("-------------------------------------------------------------------------------------\n");

    pthread_mutex_lock(&g_mutex);

    for (i = 0; i < g_record_count; i++) {
        elapsed = (unsigned long long)(now - g_records[i].first_seen);
        avg_rate = (elapsed > 0) ? (g_records[i].total_bytes / elapsed) : 0;

        printf("  %-18s %-18s %15llu %15llu %15llu\n",
               g_records[i].src_ip,
               g_records[i].dst_ip,
               g_records[i].total_bytes,
               g_records[i].peak_rate,
               avg_rate);
    }

    pthread_mutex_unlock(&g_mutex);

    printf("=====================================================================================\n");
    printf("  记录数: %d | 按 Ctrl+C 退出\n", g_record_count);
}

/* ======================== 写入线程 ======================== */

/*
 * 后台线程：每隔 UPDATE_INTERVAL 秒
 *   1. 计算各记录的峰值速率（interval_bytes / interval）
 *   2. 写入 JSON 文件
 *   3. 打印命令行表格
 *   4. 重置 interval_bytes
 */
static void *writer_thread_func(void *arg) {
    (void)arg;

    while (g_running) {
        sleep(UPDATE_INTERVAL);
        if (!g_running) break;

        pthread_mutex_lock(&g_mutex);

        /* 更新峰值速率并重置间隔字节数 */
        int i;
        for (i = 0; i < g_record_count; i++) {
            unsigned long long rate = g_records[i].interval_bytes / UPDATE_INTERVAL;
            if (rate > g_records[i].peak_rate) {
                g_records[i].peak_rate = rate;
            }
            g_records[i].interval_bytes = 0;
        }

        pthread_mutex_unlock(&g_mutex);

        /* 写入 JSON 文件和打印控制台 */
        write_json_file();
        print_console();
    }

    return NULL;
}

/* ======================== 主函数 ======================== */

/*
 * 主函数：初始化 libpcap 抓包环境，创建写入线程，进入抓包循环
 * 参数: argv[1]=网络接口名（默认 br-lan）, argv[2]=输出文件路径
 */
int main(int argc, char *argv[]) {
    char *device;
    char errbuf[PCAP_ERRBUF_SIZE];
    pcap_t *handle;
    struct bpf_program fp;
    bpf_u_int32 netmask;
    pcap_if_t *alldevs = NULL;
    pthread_t writer_tid;
    char default_output[] = "../data/traffic.json";

    /* 解析命令行参数 */
    device = (argc > 1) ? argv[1] : "br-lan";
    g_output_file = (argc > 2) ? argv[2] : default_output;

    /* 注册信号处理 */
    signal(SIGINT, signal_handler);
    signal(SIGTERM, signal_handler);

    printf("=========================================\n");
    printf("  OpenWrt 流量监控程序\n");
    printf("=========================================\n");
    printf("  监听接口: %s\n", device);
    printf("  输出文件: %s\n", g_output_file);
    printf("  更新间隔: %d 秒\n", UPDATE_INTERVAL);
    printf("=========================================\n\n");

    /* 获取子网掩码（用于 BPF 过滤） */
    if (pcap_lookupnet(device, &netmask, (bpf_u_int32 *)&netmask, errbuf) == -1) {
        fprintf(stderr, "[警告] 无法获取网络掩码: %s，使用默认值\n", errbuf);
        netmask = 0xffffff00;  /* 默认 255.255.255.0 */
    }

    /* 打开网络接口进行抓包 */
    handle = pcap_open_live(device, SNAP_LEN, 1, 1000, errbuf);
    if (handle == NULL) {
        fprintf(stderr, "[错误] 无法打开网络接口 %s: %s\n", device, errbuf);
        fprintf(stderr, "[提示] 请检查接口名称是否正确，可尝试 eth0\n");
        return 1;
    }

    /* 编译并设置 BPF 过滤规则：仅捕获 IP 数据包 */
    if (pcap_compile(handle, &fp, "ip", 1, netmask) == -1) {
        fprintf(stderr, "[错误] 编译过滤器失败: %s\n", pcap_geterr(handle));
        pcap_close(handle);
        return 1;
    }

    if (pcap_setfilter(handle, &fp) == -1) {
        fprintf(stderr, "[错误] 设置过滤器失败: %s\n", pcap_geterr(handle));
        pcap_close(handle);
        return 1;
    }

    printf("[启动] 开始捕获 IP 数据包...\n");
    printf("[提示] 在宿主机执行 ping <路由器IP> 可观察流量变化\n\n");

    /* 记录启动时间 */
    g_start_time = time(NULL);

    /* 创建写入线程 */
    if (pthread_create(&writer_tid, NULL, writer_thread_func, NULL) != 0) {
        fprintf(stderr, "[错误] 创建写入线程失败\n");
        pcap_close(handle);
        return 1;
    }

    /* 主线程进入抓包循环 */
    while (g_running) {
        if (pcap_loop(handle, 100, packet_handler, NULL) == -1) {
            if (g_running) {
                fprintf(stderr, "[错误] pcap_loop: %s\n", pcap_geterr(handle));
            }
            break;
        }
    }

    /* 等待写入线程结束 */
    g_running = 0;
    pthread_join(writer_tid, NULL);

    /* 最后写入一次 JSON */
    write_json_file();
    printf("\n[退出] 流量监控程序已停止，最终数据已写入 %s\n", g_output_file);

    /* 释放资源 */
    pcap_freealldevs(alldevs);
    pcap_close(handle);

    return 0;
}
