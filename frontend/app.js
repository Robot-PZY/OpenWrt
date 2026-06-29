const API_BASE = window.location.origin;
const CHART_EMPTY_TEXT = "等待流量数据...";

let trafficTimer = null;
let chartHistory = [];
let opHistory = [];
let currentPage = "dashboard";
let refreshInterval = 1000;
let overviewCache = null;

function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value.toFixed(0)} B`;
    if (value < 1024 ** 2) return `${(value / 1024).toFixed(2)} KB`;
    if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(2)} MB`;
    return `${(value / 1024 ** 3).toFixed(2)} GB`;
}

function formatRate(bytesPerSecond) {
    return `${formatBytes(bytesPerSecond)}/s`;
}

function formatChartRate(bytesPerSecond) {
    const value = Number(bytesPerSecond) || 0;
    if (value < 1024) return `${value.toFixed(0)} B/s`;
    if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB/s`;
    return `${(value / 1024 ** 2).toFixed(2)} MB/s`;
}

function nowStr() {
    return new Date().toLocaleTimeString("zh-CN", { hour12: false });
}

function toast(message, type = "info") {
    const container = document.getElementById("toast-container");
    const node = document.createElement("div");
    node.className = `toast ${type}`;
    node.textContent = message;
    container.appendChild(node);

    setTimeout(() => {
        node.style.opacity = "0";
        node.style.transform = "translateY(-6px)";
        node.style.transition = "0.25s ease";
    }, 2600);

    setTimeout(() => node.remove(), 3000);
}

async function apiRequest(url, method = "GET", data = null) {
    const options = {
        method,
        headers: { "Content-Type": "application/json" }
    };

    if (data && method !== "GET") {
        options.body = JSON.stringify(data);
    }

    try {
        const response = await fetch(`${API_BASE}${url}`, options);
        const payload = await response.json();
        if (!response.ok) {
            return { status: "error", message: payload.message || `HTTP ${response.status}` };
        }
        return payload;
    } catch (error) {
        return { status: "error", message: `网络错误：${error.message}` };
    }
}

function switchPage(page) {
    currentPage = page;
    document.querySelectorAll(".page").forEach((node) => node.classList.remove("active"));
    document.querySelectorAll(".nav-item").forEach((node) => node.classList.remove("active"));

    document.getElementById(`page-${page}`)?.classList.add("active");
    document.querySelector(`.nav-item[data-page="${page}"]`)?.classList.add("active");

    if (["dashboard", "traffic", "connections"].includes(page)) {
        startTrafficMonitor();
    } else {
        stopTrafficMonitor();
    }

    if (page === "firewall") fetchFirewallRules();
    if (page === "history") renderFullTimeline();
}

function updateClock() {
    document.getElementById("sys-time").textContent = new Date().toLocaleString("zh-CN", { hour12: false });
}

function setStatusChip(elementId, success) {
    const node = document.getElementById(elementId);
    if (!node) return;
    node.textContent = success ? "运行成功" : "执行失败";
    node.className = `status-chip ${success ? "success" : "error"}`;
}

function startTrafficMonitor() {
    if (trafficTimer) return;
    fetchOverview();
    fetchTrafficData();
    trafficTimer = setInterval(fetchTrafficData, refreshInterval);
}

function stopTrafficMonitor() {
    if (!trafficTimer) return;
    clearInterval(trafficTimer);
    trafficTimer = null;
}

async function fetchOverview() {
    const result = await apiRequest("/api/overview");
    if (result.status !== "success") return;

    overviewCache = result.data || {};
    document.getElementById("uptime").textContent = overviewCache.uptime || "--";
    document.getElementById("monitor-iface").textContent = overviewCache.monitor_interface || "br-lan";
    document.getElementById("system-status").textContent = overviewCache.system_status || "运行中";
    document.getElementById("host-name").textContent = overviewCache.hostname || "OpenWrt Host";
    document.getElementById("stat-rules").textContent = overviewCache.firewall_rule_count || 0;
}

async function fetchTrafficData() {
    const result = await apiRequest("/api/traffic");
    if (result.status !== "success") {
        toast(result.message || "无法获取流量数据", "error");
        return;
    }

    const data = result.data || [];
    const timestamp = result.timestamp || nowStr();
    const totalRate = data.reduce((sum, item) => sum + (Number(item.avg_rate) || 0), 0);

    chartHistory.push({
        time: timestamp,
        upload: totalRate * 0.42,
        download: totalRate * 0.58
    });

    const maxPoints = Number(document.getElementById("chart-range")?.value || 30);
    if (chartHistory.length > maxPoints) {
        chartHistory = chartHistory.slice(-maxPoints);
    }

    updateStatCards(data, totalRate);
    updateTrafficTable(data, timestamp);
    updateConnTable(data, timestamp);
    updateDetailConnTable(data, timestamp);
    updateRankList(data);
    updateHeatmap(data);
    drawTrafficChart();
}

function updateStatCards(data, totalRate) {
    const hosts = new Set(data.map((item) => item.src_ip).filter(Boolean));
    document.getElementById("stat-records").textContent = data.length;
    document.getElementById("stat-throughput").textContent = formatRate(totalRate);
    document.getElementById("stat-hosts").textContent = hosts.size;

    if (overviewCache) {
        document.getElementById("stat-rules").textContent = overviewCache.firewall_rule_count || 0;
    }
}

function updateTrafficTable(data, timestamp) {
    const tbody = document.querySelector("#traffic-table tbody");
    const empty = document.getElementById("traffic-empty");
    if (!tbody) return;

    tbody.innerHTML = "";
    document.getElementById("traffic-update-time").textContent = timestamp;
    document.getElementById("traffic-record-count").textContent = data.length;

    if (!data.length) {
        empty.style.display = "";
        return;
    }

    empty.style.display = "none";
    data.forEach((row) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td>${row.src_ip || "-"}</td>
            <td>${row.dst_ip || "-"}</td>
            <td>${formatBytes(row.total_bytes || 0)}</td>
            <td>${formatRate(row.peak_rate || 0)}</td>
            <td>${formatRate(row.avg_rate || 0)}</td>
        `;
        tbody.appendChild(tr);
    });
}

function buildConnRows(data, timestamp) {
    return data.map((row) => {
        const protocol = String(row.prot || "tcp").toUpperCase();
        const protocolClass = protocol === "TCP" ? "badge-tcp" : protocol === "UDP" ? "badge-udp" : "badge-icmp";
        return `
            <tr>
                <td>${timestamp}</td>
                <td>${row.src_ip || "-"}</td>
                <td>${row.dst_ip || "-"}</td>
                <td><span class="badge ${protocolClass}">${protocol}</span></td>
                <td>${row.port || "-"}</td>
                <td>${formatBytes(row.total_bytes || 0)}</td>
                <td><span class="badge badge-established">ESTABLISHED</span></td>
            </tr>
        `;
    }).join("");
}

function updateConnTable(data, timestamp) {
    const tbody = document.querySelector("#conn-table tbody");
    const empty = document.getElementById("conn-empty");
    if (!tbody) return;

    const rows = data.slice(0, 8);
    tbody.innerHTML = buildConnRows(rows, timestamp);
    empty.style.display = rows.length ? "none" : "";
}

function updateDetailConnTable(data, timestamp) {
    const tbody = document.querySelector("#detail-conn-table tbody");
    const empty = document.getElementById("detail-conn-empty");
    if (!tbody) return;

    tbody.innerHTML = buildConnRows(data, timestamp);
    empty.style.display = data.length ? "none" : "";
}

function updateRankList(data) {
    const container = document.getElementById("rank-list");
    const empty = document.getElementById("rank-empty");
    if (!container) return;

    const sorted = [...data].sort((a, b) => (b.total_bytes || 0) - (a.total_bytes || 0)).slice(0, 5);
    if (!sorted.length) {
        container.innerHTML = "";
        empty.style.display = "";
        return;
    }

    empty.style.display = "none";
    const maxValue = sorted[0].total_bytes || 1;
    container.innerHTML = sorted.map((row, index) => {
        const width = Math.max(8, Math.round(((row.total_bytes || 0) / maxValue) * 100));
        return `
            <div class="rank-item">
                <span class="rank-num">${index + 1}</span>
                <div>
                    <span class="rank-ip">${row.src_ip || "-"}</span>
                    <div class="rank-bar-wrap"><div class="rank-bar" style="width:${width}%"></div></div>
                    <span class="rank-value">${formatBytes(row.total_bytes || 0)}</span>
                </div>
            </div>
        `;
    }).join("");
}

function updateHeatmap(data) {
    const container = document.getElementById("heatmap-grid");
    if (!container) return;

    if (!data.length) {
        container.innerHTML = '<div class="empty">暂无热力图数据</div>';
        return;
    }

    const srcIps = [...new Set(data.map((item) => item.src_ip).filter(Boolean))].slice(0, 6);
    const dstIps = [...new Set(data.map((item) => item.dst_ip).filter(Boolean))].slice(0, 6);
    const maxBytes = Math.max(...data.map((item) => Number(item.total_bytes) || 0), 1);

    container.style.gridTemplateColumns = `84px repeat(${dstIps.length}, minmax(0, 1fr))`;
    let html = '<div class="heatmap-axis">源 \\ 目的</div>';

    dstIps.forEach((ip) => {
        html += `<div class="heatmap-axis" title="${ip}">${ip}</div>`;
    });

    srcIps.forEach((srcIp) => {
        html += `<div class="heatmap-axis" title="${srcIp}">${srcIp}</div>`;
        dstIps.forEach((dstIp) => {
            const match = data.find((item) => item.src_ip === srcIp && item.dst_ip === dstIp);
            const ratio = match ? (Number(match.total_bytes) || 0) / maxBytes : 0;
            const alpha = (0.08 + ratio * 0.92).toFixed(2);
            const blue = Math.max(0.1, ratio * 0.7).toFixed(2);
            html += `
                <div
                    class="heatmap-cell"
                    style="background: linear-gradient(135deg, rgba(76,115,255,${blue}), rgba(47,182,255,${alpha}));"
                    title="${srcIp} -> ${dstIp}: ${formatBytes(match?.total_bytes || 0)}"
                ></div>
            `;
        });
    });

    container.innerHTML = html;
}

function drawTrafficChart() {
    const canvas = document.getElementById("traffic-chart");
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    const bounds = canvas.parentElement.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = bounds.width;
    const height = bounds.height;

    canvas.width = Math.floor(width * ratio);
    canvas.height = Math.floor(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (chartHistory.length < 2) {
        ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--text-soft");
        ctx.font = "14px Segoe UI";
        ctx.textAlign = "center";
        ctx.fillText(CHART_EMPTY_TEXT, width / 2, height / 2);
        return;
    }

    const pad = { top: 18, right: 16, bottom: 34, left: 56 };
    const chartWidth = width - pad.left - pad.right;
    const chartHeight = height - pad.top - pad.bottom;
    const maxValue = Math.max(...chartHistory.flatMap((item) => [item.upload, item.download]), 1);
    const textColor = getComputedStyle(document.documentElement).getPropertyValue("--text-soft");

    for (let i = 0; i <= 4; i += 1) {
        const y = pad.top + chartHeight - (chartHeight * i) / 4;
        ctx.strokeStyle = "rgba(145, 156, 181, 0.18)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(width - pad.right, y);
        ctx.stroke();

        ctx.fillStyle = textColor;
        ctx.font = "12px Segoe UI";
        ctx.textAlign = "right";
        ctx.fillText(formatChartRate((maxValue * i) / 4), pad.left - 8, y + 4);
    }

    const drawSeries = (key, strokeColor, fillColor) => {
        const points = chartHistory.map((item, index) => ({
            x: pad.left + (chartWidth * index) / (chartHistory.length - 1),
            y: pad.top + chartHeight - ((item[key] || 0) / maxValue) * chartHeight
        }));

        const fill = ctx.createLinearGradient(0, pad.top, 0, pad.top + chartHeight);
        fill.addColorStop(0, fillColor);
        fill.addColorStop(1, "rgba(255,255,255,0)");

        ctx.beginPath();
        points.forEach((point, index) => {
            if (index === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
        });
        ctx.lineTo(points[points.length - 1].x, pad.top + chartHeight);
        ctx.lineTo(points[0].x, pad.top + chartHeight);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();

        ctx.beginPath();
        points.forEach((point, index) => {
            if (index === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
        });
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = strokeColor;
        ctx.stroke();
    };

    drawSeries("upload", "#7f61ff", "rgba(127,97,255,0.22)");
    drawSeries("download", "#2fb6ff", "rgba(47,182,255,0.16)");

    const labelStep = Math.max(1, Math.floor(chartHistory.length / 5));
    ctx.fillStyle = textColor;
    ctx.font = "12px Segoe UI";
    ctx.textAlign = "center";
    chartHistory.forEach((item, index) => {
        if (index % labelStep !== 0 && index !== chartHistory.length - 1) return;
        const x = pad.left + (chartWidth * index) / (chartHistory.length - 1);
        ctx.fillText(String(item.time).slice(-8), x, height - 8);
    });
}

async function fetchFirewallRules() {
    const result = await apiRequest("/api/firewall/list", "POST");
    if (result.status !== "success") {
        toast(result.message || "加载规则失败", "error");
        return;
    }

    const rules = result.data || [];
    updateRulesTable(rules);
    document.getElementById("stat-rules").textContent = rules.length;
    if (overviewCache) {
        overviewCache.firewall_rule_count = rules.length;
    }
}

function updateRulesTable(rules) {
    const tbody = document.querySelector("#rules-table tbody");
    const empty = document.getElementById("rules-empty");
    if (!tbody) return;

    tbody.innerHTML = "";
    document.getElementById("rule-count-label").textContent = rules.length;

    if (!rules.length) {
        empty.style.display = "";
        return;
    }

    empty.style.display = "none";
    rules.forEach((rule, index) => {
        const target = String(rule.target || "accept").toUpperCase();
        const protocol = String(rule.prot || "tcp").toUpperCase();
        const targetClass = target === "DROP" ? "badge-drop" : target === "REJECT" ? "badge-reject" : "badge-accept";
        const protocolClass = protocol === "UDP" ? "badge-udp" : protocol === "ICMP" ? "badge-icmp" : "badge-tcp";

        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td>${index + 1}</td>
            <td><span class="badge ${targetClass}">${target}</span></td>
            <td><span class="badge ${protocolClass}">${protocol}</span></td>
            <td>${rule.source || "-"}</td>
            <td>${rule.destination || "-"}</td>
            <td>${rule.port || "-"}</td>
            <td><button class="btn-delete" onclick="deleteFirewallRule('${rule.section_id.replace(/'/g, "\\'")}')">删除</button></td>
        `;
        tbody.appendChild(tr);
    });
}

function buildRuleFromForm(suffix = "") {
    return {
        protocol: document.getElementById(`protocol${suffix}`).value,
        src_ip: document.getElementById(`src-ip${suffix}`).value.trim(),
        dst_ip: document.getElementById(`dst-ip${suffix}`).value.trim(),
        src_port: document.getElementById(`src-port${suffix}`).value.trim(),
        port: document.getElementById(`port${suffix}`).value.trim(),
        action: document.getElementById(`action${suffix}`).value
    };
}

function validateRuleInput(rule) {
    if (!rule.src_ip || !rule.dst_ip) {
        return "请填写源地址和目的地址";
    }
    if (rule.protocol !== "icmp" && !rule.port) {
        return "TCP/UDP 规则必须填写目的端口";
    }
    return "";
}

function updatePortFieldState(protocolId, portId) {
    const protocol = document.getElementById(protocolId);
    const port = document.getElementById(portId);
    if (!protocol || !port) return;

    const isIcmp = protocol.value === "icmp";
    port.disabled = isIcmp;
    port.placeholder = isIcmp ? "ICMP 可留空" : "如 80";
    if (isIcmp) {
        port.value = "";
    }
}

async function addFirewallRule(rule, formId, logAppend, statusId) {
    const error = validateRuleInput(rule);
    if (error) {
        toast(error, "error");
        return;
    }

    logAppend("info", `准备添加规则：${rule.protocol.toUpperCase()} ${rule.src_ip} -> ${rule.dst_ip} ${rule.port || "*"}`);
    logAppend("info", `动作：${rule.action.toUpperCase()}`);

    const result = await apiRequest("/api/firewall/add", "POST", rule);
    if (result.status === "success") {
        logAppend("success", result.message || "规则添加成功");
        toast("规则添加成功", "success");
        document.getElementById(formId).reset();
        setStatusChip(statusId, true);
        fetchFirewallRules();
        fetchOverview();
        addOpHistory("add", `添加规则 ${rule.action.toUpperCase()} ${rule.protocol.toUpperCase()} ${rule.src_ip} -> ${rule.dst_ip}${rule.port ? `:${rule.port}` : ""}`);
        return;
    }

    logAppend("error", result.error || result.message || "规则添加失败");
    toast(result.message || "规则添加失败", "error");
    setStatusChip(statusId, false);
}

async function deleteFirewallRule(sectionId) {
    if (!window.confirm(`确认删除规则 ${sectionId} 吗？`)) return;

    appendLog("warn", `准备删除规则：${sectionId}`);
    const result = await apiRequest("/api/firewall/delete", "POST", { section_id: sectionId });
    if (result.status === "success") {
        appendLog("success", result.message || "规则删除成功");
        toast("规则删除成功", "success");
        fetchFirewallRules();
        fetchOverview();
        addOpHistory("delete", `删除规则 ${sectionId}`);
        return;
    }

    appendLog("error", result.error || result.message || "规则删除失败");
    toast(result.message || "规则删除失败", "error");
}

async function clearFirewallRules() {
    if (!window.confirm("确认清空所有实验规则吗？此操作不可撤销。")) return;

    appendLog("warn", "准备清空全部实验规则");
    const result = await apiRequest("/api/firewall/clear", "POST");
    if (result.status === "success") {
        appendLog("success", result.message || "规则已清空");
        toast("规则已清空", "success");
        fetchFirewallRules();
        fetchOverview();
        addOpHistory("clear", "清空全部实验规则");
        return;
    }

    appendLog("error", result.error || result.message || "规则清空失败");
    toast(result.message || "规则清空失败", "error");
}

function appendLog(type, message) {
    appendLine("exec-log", type, message);
}

function appendLogFull(type, message) {
    appendLine("exec-log-full", type, message);
}

function appendLine(containerId, type, message) {
    const log = document.getElementById(containerId);
    if (!log) return;
    const line = document.createElement("div");
    line.className = `term-line term-${type}`;
    line.textContent = `[${nowStr()}] ${message}`;
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
}

function addOpHistory(type, detail) {
    opHistory.unshift({ type, detail, time: nowStr() });
    renderTimeline("op-timeline", "timeline-empty", opHistory.slice(0, 5));
}

function renderTimeline(containerId, emptyId, items) {
    const container = document.getElementById(containerId);
    const empty = document.getElementById(emptyId);
    if (!container) return;

    if (!items.length) {
        container.innerHTML = "";
        if (empty) empty.style.display = "";
        return;
    }

    if (empty) empty.style.display = "none";
    container.innerHTML = items.map((item) => {
        const icon = item.type === "add" ? "+" : item.type === "delete" ? "x" : "!";
        const dotClass = item.type === "add" ? "add" : item.type === "delete" ? "delete" : "clear";
        const title = item.type === "add" ? "添加规则" : item.type === "delete" ? "删除规则" : "清空规则";

        return `
            <div class="timeline-item">
                <div class="timeline-dot ${dotClass}">${icon}</div>
                <div>
                    <div class="timeline-title">${title}</div>
                    <div class="timeline-detail">${item.detail}</div>
                </div>
                <div class="timeline-time">${item.time}</div>
            </div>
        `;
    }).join("");
}

function renderFullTimeline() {
    renderTimeline("full-timeline", "full-timeline-empty", opHistory);
}

async function exportRules() {
    const result = await apiRequest("/api/firewall/list", "POST");
    if (result.status !== "success") {
        toast("导出失败", "error");
        return;
    }

    const rules = result.data || [];
    if (!rules.length) {
        toast("当前没有可导出的规则", "info");
        return;
    }

    const blob = new Blob([JSON.stringify(rules, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `firewall-rules-${Date.now()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast("规则备份已导出", "success");
}

function initTabs() {
    document.querySelectorAll(".tab-btn").forEach((button) => {
        button.addEventListener("click", () => {
            const tabId = button.dataset.tab;
            button.parentElement.querySelectorAll(".tab-btn").forEach((item) => item.classList.remove("active"));
            button.classList.add("active");
            button.closest(".card").querySelectorAll(".tab-pane").forEach((pane) => pane.classList.remove("active"));
            document.getElementById(tabId)?.classList.add("active");
        });
    });
}

function initEvents() {
    document.querySelectorAll(".nav-item").forEach((item) => {
        item.addEventListener("click", () => switchPage(item.dataset.page));
    });

    document.getElementById("firewall-form").addEventListener("submit", (event) => {
        event.preventDefault();
        addFirewallRule(buildRuleFromForm(""), "firewall-form", appendLog, "exec-status");
    });

    document.getElementById("firewall-form-full").addEventListener("submit", (event) => {
        event.preventDefault();
        addFirewallRule(buildRuleFromForm("-full"), "firewall-form-full", appendLogFull, "exec-status-full");
    });

    document.getElementById("protocol").addEventListener("change", () => {
        updatePortFieldState("protocol", "port");
    });
    document.getElementById("protocol-full").addEventListener("change", () => {
        updatePortFieldState("protocol-full", "port-full");
    });

    document.getElementById("btn-refresh").addEventListener("click", fetchFirewallRules);
    document.getElementById("btn-clear").addEventListener("click", clearFirewallRules);
    document.getElementById("btn-refresh-chart").addEventListener("click", () => {
        chartHistory = [];
        drawTrafficChart();
        toast("图表已重置", "info");
    });
    document.getElementById("chart-range").addEventListener("change", () => {
        chartHistory = [];
    });

    document.getElementById("qa-clear").addEventListener("click", clearFirewallRules);
    document.getElementById("qa-export").addEventListener("click", exportRules);
    document.getElementById("qa-import").addEventListener("click", () => toast("导入功能暂未实现", "info"));
    document.getElementById("qa-reload").addEventListener("click", () => {
        appendLog("info", "已同步当前规则展示");
        fetchFirewallRules();
        toast("规则展示已刷新", "success");
    });

    document.getElementById("btn-fullscreen").addEventListener("click", async () => {
        if (!document.fullscreenElement) {
            await document.documentElement.requestFullscreen();
        } else {
            await document.exitFullscreen();
        }
    });

    document.getElementById("btn-theme").addEventListener("click", () => {
        const current = document.documentElement.getAttribute("data-theme");
        document.documentElement.setAttribute("data-theme", current === "dark" ? "light" : "dark");
        drawTrafficChart();
    });

    document.getElementById("btn-clear-log").addEventListener("click", () => {
        document.getElementById("exec-log").innerHTML = '<div class="term-line term-info">日志已清空</div>';
    });

    window.addEventListener("resize", () => {
        if (currentPage === "dashboard") drawTrafficChart();
    });
}

window.switchPage = switchPage;
window.deleteFirewallRule = deleteFirewallRule;

window.addEventListener("load", () => {
    updateClock();
    setInterval(updateClock, 1000);
    initTabs();
    initEvents();
    updatePortFieldState("protocol", "port");
    updatePortFieldState("protocol-full", "port-full");
    fetchOverview();
    switchPage("dashboard");
});
