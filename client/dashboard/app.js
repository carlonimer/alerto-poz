/* ==========================================================================
   ALERTO-POZ DESKTOP DASHBOARD CLIENT ENGINE
   ========================================================================== */

const POZORRUBIO_PLAZA = { lat: 16.1114, lng: 120.5482 };

// Stationary landmarks in Pozorrubio
const LANDMARKS = [
    { name: "Pozorrubio Community Hospital", type: "medical", lat: 16.1086, lng: 120.5424 },
    { name: "Rural Health Unit I (RHU I)", type: "medical", lat: 16.1110, lng: 120.5490 },
    { name: "Pozorrubio Police Station (PNP)", type: "police", lat: 16.1115, lng: 120.5484 },
    { name: "Pozorrubio Fire Station (BFP)", type: "fire", lat: 16.1118, lng: 120.5487 }
];

class CommandDashboard {
    constructor(user, authToken = null) {
        this.user = user;
        this.authToken = authToken || sessionStorage.getItem("alerto_admin_token") || localStorage.getItem("alerto_admin_token") || null;
        this.socket = null;
        
        // Hydrated states from server
        this.incidents = [];
        this.allIncidents = [];
        this.responders = [];
        this.broadcasts = [];
        this.rescue_vehicles = [];
        this.rescue_vehicle_assignments = [];
        this.currentEditingVehiclePhoto = null;
        this.water_devices = [];
        this.flood_zones = [];
        this.hardware_devices = [];
        this.hardware_button_events = [];
        this.assistanceRequests = [];
        this.barangayNotifications = [];
        this.activeHardwareEventId = null;
        this.handledHardwareEventIds = new Set();
        this.isEmergencyModalActive = false;
        this.isSimulatingHardwareTrigger = false;
        this.lastEmergencyModalActionTs = 0;
        
        this.selectedIncident = null;
        
        // Maps references
        this.map = null;
        this.incidentMarkers = {};
        this.responderMarkers = {};
        this.commandFloodZoneLayers = [];
        this.floodDrawMap = null;
        this.floodDrawExistingLayers = [];
        this.floodDrawMode = 'polygon';
        this.currentFloodDrawShapeType = 'polygon';
        this.currentFloodDrawCoords = [];
        this.currentFloodDrawRadius = 180;
        this.currentFloodDrawLayer = null;
        this.floodVertexMarkers = [];
        this.floodGpsMarker = null;
        this.isFreehandDrawing = false;

        // Option B (Assistance Request) Interactive Location Map state
        this.assistMap = null;
        this.assistPinMarker = null;
        this.assistSelectedLatLng = null;
        this.assistLastAutoAddress = '';
        this.assistGeocodeSeq = 0;
        
        this.initDOM();
        
        this.initSocket();
    }

    getAuthToken() {
        return this.authToken || sessionStorage.getItem("alerto_admin_token") || localStorage.getItem("alerto_admin_token");
    }

    initDOM() {
        // Sidebar Burger Menu toggle (persisted across all account types)
        const dashMain = document.getElementById("dash-main");
        const btnSidebarToggle = document.getElementById("btn-sidebar-toggle");
        if (dashMain && localStorage.getItem("alerto_sidebar_minimized") === "1") {
            dashMain.classList.add("sidebar-minimized");
        }
        if (btnSidebarToggle && dashMain) {
            btnSidebarToggle.addEventListener("click", () => {
                const isMin = dashMain.classList.toggle("sidebar-minimized");
                localStorage.setItem("alerto_sidebar_minimized", isMin ? "1" : "0");
                [60, 180, 320].forEach(delay => {
                    setTimeout(() => {
                        if (this.map) this.map.invalidateSize();
                        if (this.floodDrawMap) this.floodDrawMap.invalidateSize();
                        if (this.pieChartInstance) this.pieChartInstance.reflow();
                    }, delay);
                });
            });
        }

        const btnCloseIncidentPanel = document.getElementById("btn-close-incident-panel");
        if (btnCloseIncidentPanel) {
            btnCloseIncidentPanel.addEventListener("click", () => {
                this.deselectIncident();
            });
        }

        // Tab buttons toggles
        this.tabBtns = document.querySelectorAll(".sidebar-nav .nav-btn");
        this.panes = document.querySelectorAll(".dashboard-viewport .tab-pane");
        
        this.tabBtns.forEach(btn => {
            btn.addEventListener("click", (e) => {
                const tabId = btn.getAttribute("data-tab");
                this.tabBtns.forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                
                this.panes.forEach(pane => {
                    pane.classList.remove("active");
                    if (pane.id === `pane-${tabId}`) {
                        pane.classList.add("active");
                    }
                });
                
                if (tabId === 'map' && this.map) {
                    setTimeout(() => this.map.invalidateSize(), 100);
                    // If user manually clicked the Command Map tab, deselect incident and hide management panels
                    if (e && e.isTrusted) {
                        this.deselectIncident();
                    }
                }
                
                if (tabId === 'logs') {
                    const badge = document.getElementById("unread-count");
                    badge.classList.add("hidden");
                    badge.textContent = "0";
                }
                
                if (tabId === 'analytics') {
                    this.updateAnalytics();
                    if (this.pieChartInstance) {
                        setTimeout(() => this.pieChartInstance.reflow(), 50);
                    }
                }

                if (tabId === 'history') {
                    this.renderHistoryRecords();
                }

                if (tabId === 'feedbacks') {
                    this.loadFeedbacks();
                }

                if (tabId === 'id_verifications') {
                    this.loadIdVerifications();
                }

                if (tabId === 'weather_control') {
                    this.loadWeatherStatus();
                    this.loadWeatherHistory();
                }

                if (tabId === 'brgy_assist') {
                    this.loadBarangayDashboardState();
                    setTimeout(() => {
                        if (this.floodDrawMap) this.floodDrawMap.invalidateSize();
                        this.renderActiveFloodZonesList();
                    }, 80);
                }

                if (tabId === 'assistance_requests') {
                    this.fetchAdminIncidents();
                    this.renderMdrrmoFloodReports();
                    this.renderAssistanceRequests();
                }

                if (tabId === 'rescue_vehicles') {
                    this.loadRescueVehicles();
                }
            });
        });

        this.initFloodDrawControls();
        this.initRescueVehicleControls();
        window.dashDeleteFloodZone = (id) => this.deleteFloodZone(id);
        window.dashFocusFloodZone = (id) => this.focusFloodZoneOnMap(id);
        window.dashUpdateFloodReport = (id) => this.updateMdrrmoFloodReport(id);
        window.dashUpdateAssistanceRequest = (id) => this.updateMdrrmoAssistanceRequest(id);
        window.dashPrefillBrgyNotif = (brgy, msg) => this.prefillMdrrmoBrgyNotification(brgy, msg);
        window.dashEditRescueVehicle = (id) => this.openEditRescueVehicleModal(id);
        window.dashDeleteRescueVehicle = (id) => this.deleteRescueVehicle(id);
        window.dashOpenAssignRescueVehicle = (id) => this.openAssignRescueVehicleModal(id);
        window.dashReturnRescueVehicle = (id) => this.returnRescueVehicle(id);
        window.dashOpenIncidentChat = (id) => this.openIncidentChat(id);

        // Weather Status Control bindings
        const btnRefreshWeather = document.getElementById("btn-refresh-weather");
        if (btnRefreshWeather) {
            btnRefreshWeather.addEventListener("click", () => {
                this.loadWeatherStatus();
                this.loadWeatherHistory();
            });
        }
        const btnRefreshWeatherHist = document.getElementById("btn-refresh-weather-history");
        if (btnRefreshWeatherHist) {
            btnRefreshWeatherHist.addEventListener("click", () => this.loadWeatherHistory());
        }
        const headerWeatherBadge = document.getElementById("header-weather-badge");
        if (headerWeatherBadge) {
            headerWeatherBadge.addEventListener("click", () => {
                const btnNav = document.getElementById("nav-btn-weather-control");
                if (btnNav) btnNav.click();
            });
        }
        window.dashPromptWeatherChange = (status) => this.promptWeatherChange(status);

        // ID Verification filters & bindings
        const idFilter = document.getElementById("id-verif-status-filter");
        if (idFilter) {
            idFilter.addEventListener("change", () => this.loadIdVerifications());
        }
        const btnRefreshId = document.getElementById("btn-refresh-id-verifs");
        if (btnRefreshId) {
            btnRefreshId.addEventListener("click", () => this.loadIdVerifications());
        }
        window.dashOpenIdReview = (userId) => this.openIdReviewModal(userId);
        window.dashQuickApproveId = (userId) => this.submitIdReview(userId, 'approve');
        window.dashQuickRejectId = (userId) => this.promptRejectId(userId);

        // Dispatch console
        this.statusSelector = document.getElementById("incident-status-selector");
        this.unitSelector = document.getElementById("responder-unit-selector");
        this.vehicleSelector = document.getElementById("vehicle-selector");
        this.dispatchBtn = document.getElementById("dispatch-submit");
        const unitGroupEl = document.getElementById("dispatch-unit-group") || (this.unitSelector ? this.unitSelector.closest('.form-group') : null);
        const vehicleGroupEl = document.getElementById("dispatch-vehicle-group") || (this.vehicleSelector ? this.vehicleSelector.closest('.form-group') : null);
        if (this.user && this.user.type === 'barangay_admin') {
            if (unitGroupEl) {
                unitGroupEl.classList.add("hidden");
                unitGroupEl.style.setProperty("display", "none", "important");
            }
            if (vehicleGroupEl) {
                vehicleGroupEl.classList.remove("hidden");
                vehicleGroupEl.style.display = '';
            }
        } else {
            if (unitGroupEl) {
                unitGroupEl.classList.remove("hidden");
                unitGroupEl.style.display = '';
            }
            if (vehicleGroupEl) {
                vehicleGroupEl.classList.add("hidden");
                vehicleGroupEl.style.setProperty("display", "none", "important");
            }
        }
        this.dispatchBtn.addEventListener("click", () => this.handleDispatch());

        // Broadcast forms
        this.broadcastForm = document.getElementById("compose-broadcast-form");
        this.broadcastForm.addEventListener("submit", (e) => {
            e.preventDefault();
            this.handleSendBroadcast();
        });

        // Barangay Flood Report & Assistance Request forms
        const brgyFloodForm = document.getElementById("brgy-flood-report-form");
        if (brgyFloodForm) {
            brgyFloodForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                await this.handleSubmitFloodReport();
            });
        }

        const brgyAssistForm = document.getElementById("brgy-assist-form");
        if (brgyAssistForm) {
            brgyAssistForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                await this.handleBarangayAssist();
            });
        }

        const mdrrmoBrgyNotifForm = document.getElementById("mdrrmo-brgy-notif-form");
        if (mdrrmoBrgyNotifForm) {
            mdrrmoBrgyNotifForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                await this.handleSendMdrrmoBarangayNotification();
            });
        }

        // Call overlays Accept/Decline button bindings
        document.getElementById("btn-accept-dash-call").addEventListener("click", () => this.acceptCall());
        document.getElementById("btn-decline-dash-call").addEventListener("click", () => this.declineCall());
        
        // Dispatcher Comms Bindings
        this.adminChatInput = document.getElementById("admin-chat-input");
        document.getElementById("btn-admin-send").addEventListener("click", () => this.sendDispatcherChat());
        this.adminChatInput.addEventListener("keypress", (e) => {
            if (e.key === "Enter") this.sendDispatcherChat();
        });
        document.getElementById("btn-admin-call").addEventListener("click", () => this.initiateCall('audio'));
        document.getElementById("btn-admin-video").addEventListener("click", () => this.initiateCall('video'));
        const btnAdminAttach = document.getElementById("btn-admin-attach");
        const adminChatFile = document.getElementById("admin-chat-file");
        btnAdminAttach.addEventListener("click", () => {
            adminChatFile.removeAttribute("capture");
            adminChatFile.click();
        });

        const btnAdminCamera = document.getElementById("btn-admin-camera");
        if (btnAdminCamera) {
            btnAdminCamera.addEventListener("click", () => {
                if (typeof openWebcamUI !== 'undefined') {
                    const opened = openWebcamUI((file) => {
                        const dataTransfer = new DataTransfer();
                        dataTransfer.items.add(file);
                        adminChatFile.files = dataTransfer.files;
                        adminChatFile.dispatchEvent(new Event('change'));
                    });
                    if (!opened) {
                        adminChatFile.setAttribute("capture", "environment");
                        adminChatFile.click();
                    }
                } else {
                    adminChatFile.setAttribute("capture", "environment");
                    adminChatFile.click();
                }
            });
        }
        
        const btnBrgyAssist = document.getElementById("btn-brgy-assist");
        if (btnBrgyAssist) {
            btnBrgyAssist.addEventListener("click", async () => {
                const confirmed = confirm("Are you sure you want to request emergency assistance from MDRRMO?");
                if (!confirmed) return;
                
                try {
                    const res = await fetch("/api/iot/barangay-assist", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            barangay: this.user.barangay,
                            lat: 16.1114,
                            lng: 120.5482
                        })
                    });
                    const data = await res.json();
                    if (data.success) {
                        alert("MDRRMO has been alerted and assistance has been requested.");
                    } else {
                        alert("Failed to request assistance: " + data.error);
                    }
                } catch(e) {
                    alert("Network error.");
                }
            });
        }
        
        const btnMaximizeChat = document.getElementById("btn-maximize-chat");
        if (btnMaximizeChat) {
            btnMaximizeChat.addEventListener("click", (e) => {
                e.preventDefault();
                const container = document.getElementById("dispatcher-chat-container");
                const icon = btnMaximizeChat.querySelector("i");
                const mapGrid = document.querySelector(".map-layout-grid");
                const chatCard = document.querySelector(".sidebar-card.chat-card");
                
                if (mapGrid.classList.contains("chat-workspace-mode")) {
                    // Minimize
                    mapGrid.classList.remove("chat-workspace-mode");
                    chatCard.appendChild(container);
                    icon.classList.remove("fa-compress");
                    icon.classList.add("fa-expand");
                    
                    if (this.map) {
                        setTimeout(() => this.map.invalidateSize(), 300);
                    }
                } else {
                    // Maximize
                    mapGrid.classList.add("chat-workspace-mode");
                    const mapPanel = document.querySelector(".map-panel");
                    mapGrid.insertBefore(container, mapPanel);
                    icon.classList.remove("fa-expand");
                    icon.classList.add("fa-compress");
                }
                
                // Scroll to bottom of chat
                const feed = document.getElementById('dispatcher-chat-feed');
                if(feed) feed.scrollTop = feed.scrollHeight;
            });
        }
        
        const handleAdminFileUpload = async (e) => {
            const file = e.target.files[0];
            if (!file || !this.selectedIncident) return;
            
            const attachBtn = document.getElementById("btn-admin-attach");
            const cameraBtn = document.getElementById("btn-admin-camera");
            if (attachBtn) attachBtn.disabled = true;
            if (cameraBtn) cameraBtn.disabled = true;

            const isVideo = file.type.startsWith("video/") || file.name.match(/\.(mp4|webm|mov|3gp|mkv|avi)$/i);
            const type = isVideo ? "video" : "image";
            const clientMessageId = 'admin-media-' + Date.now() + '-' + Math.random().toString(36).substring(2, 9);
            const fd = new FormData();
            const senderId = this.user ? (this.user.username || this.user.id || 'ADMIN') : 'ADMIN';
            const senderRole = this.user && this.user.type === 'barangay_admin' ? `Barangay ${this.user.barangay || 'Official'}` : 'Command Center';
            fd.append('senderId', senderId);
            fd.append('senderRole', senderRole);
            fd.append('messageType', type);
            fd.append('clientMessageId', clientMessageId);
            fd.append('media', file);
            
            try {
                const token = this.getAuthToken();
                const headers = {};
                if (token) headers['Authorization'] = `Bearer ${token}`;
                const res = await fetch(`/api/incidents/${this.selectedIncident.id}/messages`, {
                    method: "POST",
                    headers,
                    body: fd
                });
                if (!res.ok) {
                    const errData = await res.json().catch(() => ({}));
                    throw new Error(errData.error || `Upload failed with status ${res.status}`);
                }
            } catch (err) {
                console.error("Media upload error:", err);
                alert("Failed to upload attachment: " + (err.message || "Network error. Please try again."));
            } finally {
                if (attachBtn) attachBtn.disabled = false;
                if (cameraBtn) cameraBtn.disabled = false;
                e.target.value = "";
            }
        };

        document.getElementById("admin-chat-file").addEventListener("change", handleAdminFileUpload);

        // Responder Management Bindings
        window.dashCloseResponderModal = () => {
            document.getElementById("responder-modal").classList.add("hidden");
            document.body.style.overflow = "";
        };

        document.getElementById("btn-add-responder").addEventListener("click", () => {
            document.getElementById("responder-form").reset();
            document.getElementById("resp-id").value = "";
            document.getElementById("resp-modal-title").textContent = "Add Responder";
            document.getElementById("responder-modal").classList.remove("hidden");
            document.body.style.overflow = "hidden";
        });
        
        document.getElementById("responder-form").addEventListener("submit", (e) => {
            e.preventDefault();
            this.handleSaveResponder();
        });

        // Responder Filters
        document.getElementById("resp-search").addEventListener("input", () => this.renderRespondersGrid());
        document.getElementById("resp-filter-type").addEventListener("change", () => this.renderRespondersGrid());
        document.getElementById("resp-filter-status").addEventListener("change", () => this.renderRespondersGrid());

        window.dashEditResponder = (id) => this.editResponder(id);
        window.dashDeleteResponder = (id) => this.deleteResponder(id);

        // History View Bindings
        this.histSearch = document.getElementById("hist-search");
        this.histStatusFilter = document.getElementById("hist-status-filter");
        this.histTypeFilter = document.getElementById("hist-type-filter");
        this.histDateFilter = document.getElementById("hist-date-filter");
        this.btnHistClear = document.getElementById("btn-hist-clear");
        this.historyTableBody = document.getElementById("history-table-body");
        
        this.histTotal = document.getElementById("hist-total");
        this.histPending = document.getElementById("hist-pending");
        this.histResolved = document.getElementById("hist-resolved");
        this.histCancelled = document.getElementById("hist-cancelled");

        if (this.histSearch) {
            this.histSearch.addEventListener("input", () => this.renderHistoryRecords());
            this.histStatusFilter.addEventListener("change", () => this.renderHistoryRecords());
            this.histTypeFilter.addEventListener("change", () => this.renderHistoryRecords());
            this.histDateFilter.addEventListener("change", () => this.renderHistoryRecords());
            this.btnHistClear.addEventListener("click", () => {
                this.histSearch.value = "";
                this.histStatusFilter.value = "all";
                this.histTypeFilter.value = "all";
                this.histDateFilter.value = "";
                this.renderHistoryRecords();
            });
        }
        
        window.dashViewHistoryDetails = (id) => this.viewHistoryDetails(id);
        window.dashViewMapLocation = (lat, lng, id) => this.viewMapLocation(lat, lng, id);
        window.dashAcknowledgeIncident = (id) => this.acknowledgeIncident(id);

        if (this.user && this.user.type === 'barangay_admin') {
            this.setupBarangayAccountUI();
        }

        // Auto-refresh analytics every 10 seconds
        setInterval(() => this.updateAnalytics(), 10000);
    }

    setupBarangayAccountUI() {
        const logsTabSpan = document.querySelector(".nav-btn[data-tab='logs'] span:not(.badge-count)");
        if (logsTabSpan) logsTabSpan.textContent = "Emergency Reports";
        const logsHeading = document.querySelector("#pane-logs h3");
        if (logsHeading && this.user && this.user.barangay) {
            logsHeading.textContent = `Barangay ${this.user.barangay} Emergency Reports`;
        }
        const statusFilter = document.getElementById("logs-filter-status");
        if (statusFilter && !statusFilter.querySelector("option[value='acknowledged']")) {
            const ackOpt = document.createElement("option");
            ackOpt.value = "acknowledged";
            ackOpt.textContent = "Acknowledged";
            const pendingOpt = statusFilter.querySelector("option[value='pending']");
            if (pendingOpt && pendingOpt.nextSibling) {
                statusFilter.insertBefore(ackOpt, pendingOpt.nextSibling);
            } else {
                statusFilter.appendChild(ackOpt);
            }
        }
    }

    normalizeCategory(inc) {
        if (!inc) return null;
        const statusLower = String(inc.status || '').trim().toLowerCase();
        const raw = String(inc.category || inc.type || '').trim().toLowerCase();
        if (!raw || raw === 'draft') {
            return null;
        }
        if (raw === 'medical' || raw === 'med' || raw === 'ambulance' || raw === 'health') return 'medical';
        if (raw === 'fire' || raw === 'bfp') return 'fire';
        if (raw === 'police' || raw === 'crime' || raw === 'pnp' || raw === 'law enforcement') return 'police';
        if (raw === 'barangay' || raw === 'brgy') return 'barangay';
        if (raw === 'roadcrash' || raw === 'road_crash' || raw === 'road crash' || raw === 'road-crash' || raw === 'accident' || raw === 'vehicular' || raw === 'crash') return 'roadcrash';
        if (raw === 'report' || raw === 'general report' || raw === 'other' || raw === 'flood' || raw === 'rescue' || raw === 'disaster' || raw === 'hardware emergency') return 'report';
        return statusLower === 'draft' ? null : 'report';
    }

    formatCategoryLabel(incOrKey) {
        const labelMap = {
            medical: 'Medical',
            fire: 'Fire',
            police: 'Police',
            barangay: 'Barangay',
            roadcrash: 'Road Crash',
            report: 'Report'
        };
        if (typeof incOrKey === 'string') {
            const norm = this.normalizeCategory({ category: incOrKey, status: 'pending' });
            return (norm && labelMap[norm]) || incOrKey;
        }
        const key = this.normalizeCategory(incOrKey);
        if (key && labelMap[key]) return labelMap[key];
        return (incOrKey && (incOrKey.type || incOrKey.category)) || 'Unknown';
    }

    upsertSharedIncident(incident) {
        if (!incident || !incident.id) return;
        const stLower = String(incident.status || '').trim().toLowerCase();
        const idx = this.allIncidents.findIndex(i => i.id === incident.id);
        if (stLower === 'draft' && !this.normalizeCategory(incident)) {
            if (idx !== -1) this.allIncidents.splice(idx, 1);
            return;
        }
        if (idx !== -1) {
            this.allIncidents[idx] = incident;
        } else {
            this.allIncidents.unshift(incident);
        }
    }

    isBarangayFloodIncidentRecord(inc) {
        const d = String((inc && inc.details) || '').trim().toUpperCase();
        return d.startsWith('[BARANGAY FLOOD ALERT') || d.startsWith('[BARANGAY FLOOD REPORT');
    }

    isBarangayAssistanceIncident(inc) {
        const d = String((inc && inc.details) || '').trim().toUpperCase();
        const phone = String((inc && inc.reporterPhone) || '').trim().toUpperCase();
        return d.startsWith('[BARANGAY ASSISTANCE REQUEST') || phone.startsWith('ALERTO-BRGY-') || phone.startsWith('ALERTO-DEMO-');
    }

    filterIncidents(incidentsList) {
        const cleaned = (incidentsList || []).filter(inc => !this.isBarangayFloodIncidentRecord(inc));
        if (!this.user || !this.user.type) return cleaned;
        const role = this.user.type; // bfp_admin, pnp_admin, mdrrmo_admin, barangay_admin
        const normalizeBrgy = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        const brgy = normalizeBrgy(this.user.barangay);

        return cleaned.filter(inc => {
            // Map legacy null assigned_agency based on category
            let agency = inc.assigned_agency;
            const cat = (inc.category || '').toLowerCase();
            if (!agency) {
                if (cat === 'fire') agency = 'BFP';
                else if (cat === 'crime' || cat === 'police') agency = 'PNP';
                else if (cat === 'barangay') agency = 'Barangay';
                else agency = 'MDRRMO';
            }

            if (role === 'bfp_admin') return agency === 'BFP';
            if (role === 'pnp_admin') return agency === 'PNP';
            if (role === 'barangay_admin') {
                const incBrgy = normalizeBrgy(inc.barangay);
                return (agency === 'Barangay' || cat === 'barangay' || this.isBarangayAssistanceIncident(inc)) && Boolean(incBrgy) && incBrgy === brgy;
            }
            if (role === 'mdrrmo_admin') {
                // MDRRMO account ONLY receives 'report' category citizen reports (and official Barangay Assistance Requests to MDRRMO).
                // Strictly exclude BARANGAY, MEDICAL, POLICE, ROADCRASH, and FIRE citizen reports.
                if (this.isBarangayAssistanceIncident(inc)) return true;
                return this.normalizeCategory(inc) === 'report';
            }
            
            return true;
        });
    }

    initSocket() {
        // Handle VS Code Live Server testing ports
        const socketUrl = (window.location.port === '5500' || window.location.port === '5501') 
            ? 'https://alerto-poz.onrender.com' 
            : '';
        this.socket = io(socketUrl);
        
        this.socket.on('connect', () => {
            this.updateNetworkUI(true);
            const token = this.getAuthToken();
            if (token) {
                this.socket.emit('register-admin-session', { token });
            }
            if (this.user && this.user.type === 'barangay_admin') {
                this.loadBarangayDashboardState({ checkPendingEvent: true });
            }
        });
        
        this.socket.on('disconnect', () => {
            this.updateNetworkUI(false);
        });

        // Load initial state database from backend server
        this.socket.on('init-state', async (db) => {
            if (db && Array.isArray(db.incidents)) {
                this.allIncidents = db.incidents.filter(i => !this.isBarangayFloodIncidentRecord(i) && ((i.status || '').toLowerCase() !== 'draft' || Boolean(this.normalizeCategory(i))));
            }
            // Fetch strictly authorized incidents via API instead of public broadcast
            await this.fetchAdminIncidents();

            this.responders = db.responders || [];
            this.broadcasts = db.broadcasts || [];
            this.rescue_vehicles = db.rescue_vehicles || [];
            this.rescue_vehicle_assignments = db.rescue_vehicle_assignments || [];
            this.water_devices = db.water_devices || [];
            this.flood_zones = (db.flood_zones || []).filter(z => !['deleted', 'subsided'].includes(String(z.status || 'active').toLowerCase()));
            this.hardware_devices = db.hardware_devices || [];
            this.hardware_button_events = db.hardware_button_events || [];
            if (Array.isArray(db.barangay_assistance_requests) && db.barangay_assistance_requests.length > 0 && (!this.assistanceRequests || this.assistanceRequests.length === 0)) {
                this.assistanceRequests = db.barangay_assistance_requests;
            }
            if (Array.isArray(db.barangay_notifications) && db.barangay_notifications.length > 0 && (!this.barangayNotifications || this.barangayNotifications.length === 0)) {
                this.barangayNotifications = db.barangay_notifications;
            }
            
            this.renderAll();
            if (this.user && this.user.type === 'barangay_admin') {
                this.loadBarangayDashboardState({ checkPendingEvent: false });
            }
        });

        // Live report event
        this.socket.on('new-incident-alert', (report) => {
            // Update shared database view for all accounts (Analytics & Category Reports)
            this.upsertSharedIncident(report);
            this.renderHistoryRecords();
            this.updateAnalytics();

            // Check if user is allowed to manage/respond to this incident
            const filtered = this.filterIncidents([report]);
            if (filtered.length === 0) return;

            // Prevent duplicates
            const existingIdx = this.incidents.findIndex(i => i.id === report.id);
            if (existingIdx !== -1) {
                this.incidents[existingIdx] = report;
            } else {
                this.incidents.unshift(report);
            }
            
            // Notification sound
            this.playAlertSound();
            
            // Log unread badge increment
            const logTab = document.querySelector("[data-tab='logs']");
            if (!logTab.classList.contains("active")) {
                const badge = document.getElementById("unread-count");
                let count = parseInt(badge.textContent) + 1;
                badge.textContent = count;
                badge.classList.remove("hidden");
            }
            
            // Map markers adding
            this.plotIncidentMarker(report);
            
            this.renderLogsTable();
        });

        this.socket.on('chat-message-receive', (msg) => {
            if (!msg || !msg.incident_id) return;
            const isSelected = this.selectedIncident && String(this.selectedIncident.id) === String(msg.incident_id);
            if (isSelected) {
                if (!this.seenMessageIds) this.seenMessageIds = new Set();
                const idKey = msg.id ? String(msg.id) : null;
                const clientKey = msg.client_message_id ? String(msg.client_message_id) : null;
                if (idKey && this.seenMessageIds.has(idKey)) return;
                if (clientKey && this.seenMessageIds.has(clientKey)) return;
                if (idKey) this.seenMessageIds.add(idKey);
                if (clientKey) this.seenMessageIds.add(clientKey);

                const feed = document.getElementById("dispatcher-chat-feed");
                if (feed) {
                    feed.insertAdjacentHTML('beforeend', this.buildMessageHtml(msg));
                    feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
                }
            } else {
                // Notify Barangay Admin or MDRRMO when the other party replies on a visible incident while chat isn't open
                const targetInc = (this.incidents || []).find(i => String(i.id) === String(msg.incident_id));
                if (targetInc && !this.isMessageFromCurrentViewer(msg)) {
                    this.playAlertSound();
                    this.showIncomingChatToast(msg, targetInc);
                }
            }
        });

        // State changes forwarded from other clients
        this.socket.on('incident-deleted', (data) => {
            const allIdx = this.allIncidents.findIndex(i => i.id === data.id);
            if (allIdx > -1) {
                this.allIncidents.splice(allIdx, 1);
            }
            const index = this.incidents.findIndex(i => i.id === data.id);
            if (index > -1) {
                this.incidents.splice(index, 1);
                this.renderLogsTable();
            }
            this.renderHistoryRecords();
            this.updateAnalytics();
        });

        this.socket.on('incident_status_changed', (incident) => {
            this.upsertSharedIncident(incident);
            this.renderHistoryRecords();
            this.updateAnalytics();
        });

        this.socket.on('incident-updated', (incident) => {
            // Always update shared dataset so all accounts see real-time category reports
            this.upsertSharedIncident(incident);
            this.renderHistoryRecords();
            this.updateAnalytics();

            const filtered = this.filterIncidents([incident]);
            const idx = this.incidents.findIndex(i => i.id === incident.id);

            if (filtered.length === 0) {
                // If it was assigned to us before but now isn't, remove it.
                if (idx !== -1) {
                    this.incidents.splice(idx, 1);
                    this.renderLogsTable();
                    // Also clear markers if any
                    if (this.gpsStreams && this.gpsStreams[incident.id]) {
                        clearInterval(this.gpsStreams[incident.id]);
                        delete this.gpsStreams[incident.id];
                    }
                    if (this.incidentMarkers && this.incidentMarkers[incident.id]) {
                        this.map.removeLayer(this.incidentMarkers[incident.id]);
                        delete this.incidentMarkers[incident.id];
                    }
                }
                return;
            }

            if (idx !== -1) {
                this.incidents[idx] = incident;
            } else {
                // It's newly assigned to this agency (e.g., draft activated with a new category)
                this.incidents.unshift(incident);
                // Also plot the marker since it wasn't there before
                this.plotIncidentMarker(incident);
                if (this.user && (this.user.type === 'barangay_admin' || this.user.type === 'mdrrmo_admin')) {
                    this.playAlertSound();
                    const logTab = document.querySelector("[data-tab='logs']");
                    if (logTab && !logTab.classList.contains("active")) {
                        const badge = document.getElementById("unread-count");
                        if (badge) {
                            let count = (parseInt(badge.textContent) || 0) + 1;
                            badge.textContent = count;
                            badge.classList.remove("hidden");
                        }
                    }
                }
            }

            this.renderLogsTable();
                
                // Update marker color if enroute/resolved
                if (incident.status === 'resolved' || incident.status === 'cancelled' || incident.status === 'closed') {
                    if (this.gpsStreams && this.gpsStreams[incident.id]) {
                        clearInterval(this.gpsStreams[incident.id]);
                        delete this.gpsStreams[incident.id];
                    }
                    if (this.incidentMarkers[incident.id]) {
                        this.map.removeLayer(this.incidentMarkers[incident.id]);
                        delete this.incidentMarkers[incident.id];
                    }
                    if (this.selectedIncident && this.selectedIncident.id === incident.id) {
                        this.deselectIncident();
                    }
                } else {
                    const marker = this.incidentMarkers[incident.id];
                    if (marker) {
                        if (this.selectedIncident) {
                            if (this.selectedIncident.id !== incident.id) {
                                if (this.map.hasLayer(marker)) this.map.removeLayer(marker);
                            } else {
                                if (!this.map.hasLayer(marker)) marker.addTo(this.map);
                            }
                        } else {
                            const isBrgyActive = this.user && this.user.type === 'barangay_admin' && ['pending', 'new', 'acknowledged', 'dispatching'].includes((incident.status || '').toLowerCase());
                            if (incident.status === 'pending' || incident.status === 'new' || isBrgyActive) {
                                if (!this.map.hasLayer(marker)) marker.addTo(this.map);
                            } else {
                                if (this.map.hasLayer(marker)) this.map.removeLayer(marker);
                            }
                        }

                        if (incident.status === 'enroute') {
                            const enrouteIcon = L.divIcon({
                                className: 'incident-gps-marker pulse-marker-warning',
                                html: '<div style="background-color:#f59e0b; border:2px solid #fff; border-radius:50%; width:20px; height:20px; box-shadow:0 0 10px rgba(245,158,11,0.8);"></div>'
                            });
                            marker.setIcon(enrouteIcon);
                        } else if (incident.status === 'pending' || incident.status === 'new') {
                            const defaultIcon = L.divIcon({
                                className: 'incident-pin',
                                html: '<div style="color: #ef4444; font-size: 32px; text-shadow: 0 3px 5px rgba(0,0,0,0.5); text-align: center;"><i class="fa-solid fa-location-dot"></i></div>',
                                iconAnchor: [11, 32],
                                popupAnchor: [0, -32]
                            });
                            marker.setIcon(defaultIcon);
                        }
                    }
                }
                
                // Chat & details auto-update
                if (this.selectedIncident && this.selectedIncident.id === incident.id && incident.status !== 'resolved' && incident.status !== 'closed') {
                    this.selectedIncident = incident;
                    if (this.user && this.user.type === 'barangay_admin') {
                        this.selectIncidentForDispatch(incident.id);
                    } else {
                        this.renderDispatcherChat(incident);
                    }
                }
        });

        this.socket.on('barangay-assistance-request', (req) => {
            if (!req) return;
            if (!this.assistanceRequests) this.assistanceRequests = [];
            const idx = this.assistanceRequests.findIndex(r => r.id === req.id);
            if (idx !== -1) this.assistanceRequests[idx] = req;
            else this.assistanceRequests.unshift(req);

            if (this.user && this.user.type === 'mdrrmo_admin') {
                this.renderAssistanceRequests();
                const navBtn = document.getElementById("nav-btn-assistance-reqs");
                if (navBtn) {
                    navBtn.style.animation = "pulse 1s infinite alternate";
                    setTimeout(() => { navBtn.style.animation = ""; }, 5000);
                }
            } else if (this.user && this.user.type === 'barangay_admin') {
                this.renderBarangayAssistanceHistory();
            }
        });

        this.socket.on('barangay-assistance-request-updated', (req) => {
            if (!req) return;
            if (!this.assistanceRequests) this.assistanceRequests = [];
            const idx = this.assistanceRequests.findIndex(r => r.id === req.id);
            if (idx !== -1) this.assistanceRequests[idx] = req;
            else this.assistanceRequests.unshift(req);

            if (this.user && this.user.type === 'mdrrmo_admin') {
                this.renderAssistanceRequests();
            } else if (this.user && this.user.type === 'barangay_admin') {
                this.renderBarangayAssistanceHistory();
            }
        });

        this.socket.on('hardware-device-status', (dev) => {
            if (!dev) return;
            if (!this.hardware_devices) this.hardware_devices = [];
            const idx = this.hardware_devices.findIndex(d => d.device_id === dev.device_id);
            if (idx !== -1) this.hardware_devices[idx] = { ...this.hardware_devices[idx], ...dev };
            else this.hardware_devices.unshift(dev);
            if (this.user && this.user.type === 'barangay_admin') {
                this.renderBarangayHardwareStatus();
            }
        });

        this.socket.on('barangay-community-notification', (notif) => {
            if (!notif || !this.user) return;
            const myBrgy = String(this.user.barangay || '').trim().toLowerCase();
            const targetBrgy = String(notif.barangay || '').trim().toLowerCase();
            if (this.user.type === 'barangay_admin' && myBrgy && myBrgy === targetBrgy) {
                if (!this.barangayNotifications) this.barangayNotifications = [];
                if (!this.barangayNotifications.some(n => n.id === notif.id)) {
                    this.barangayNotifications.unshift(notif);
                }
                this.renderBarangayCommunityNotifications();
                this.playAlertSound();
            }
        });

        this.socket.on('responder-updated', (responder) => {
            const idx = this.responders.findIndex(r => r.id === responder.id);
            if (idx !== -1) {
                this.responders[idx] = responder;
                this.renderRespondersGrid();
                this.updateUnitDropdown();
                if (this.map) {
                    this.updateRespondersOnMap();
                }
            }
        });

        // Listen for live responder GPS tracks animation updates
        this.socket.on('responder-gps-changed', (data) => {
            const { id, lat, lng } = data;
            const r = this.responders.find(res => res.id === id);
            if (r) {
                r.lat = lat;
                r.lng = lng;
            }
            if (this.responderMarkers[id]) {
                this.responderMarkers[id].setLatLng([lat, lng]);
            }
        });

        // Listen for incoming voice/video calls
        this.socket.on('call-status-updated', (data) => {
            this.handleCallStatusUpdate(data);
        });

        // Listen for check-in coordinates mapping
        this.socket.on('new-checkin-received', (data) => {
            this.handleNewCheckin(data);
        });

        // Listen for citizen ID verification submissions & status updates
        this.socket.on('id-verification-updated', () => {
            this.updatePendingIdCount();
            const activeTab = document.querySelector(".sidebar-nav .nav-btn.active");
            if (activeTab && activeTab.getAttribute("data-tab") === "id_verifications") {
                this.loadIdVerifications();
            }
        });

        // Listen for global weather status updates
        this.socket.on('weather-status-updated', (data) => {
            this.handleWeatherUpdate(data);
        });

        // Listen for ESP32 Barangay Hardware Push Button (GPIO 16) trigger
        this.socket.on('barangay-hardware-button-pressed', (data) => {
            this.handleHardwareButtonPressed(data);
        });

        // Listen for real-time drawn Flood Zone updates
        this.socket.on('flood-zone-updated', (data) => {
            if (data && Array.isArray(data.flood_zones)) {
                this.flood_zones = data.flood_zones.filter(z => !['deleted', 'subsided'].includes(String(z.status || 'active').toLowerCase()));
            } else if (data && data.floodZone) {
                const idx = this.flood_zones.findIndex(z => z.id === data.floodZone.id);
                if (idx !== -1) this.flood_zones[idx] = data.floodZone;
                else this.flood_zones.unshift(data.floodZone);
            }
            this.renderFloodZonesOnCommandMap();
            this.renderFloodZonesOnDrawMap();
            this.renderActiveFloodZonesList();
            this.renderMdrrmoFloodReports();
            this.renderBarangayFloodReportsHistory();
        });

        // Listen for real-time Rescue Vehicle CRUD & Assignment updates
        this.socket.on('rescue-vehicles-updated', (data) => {
            if (data && Array.isArray(data.rescue_vehicles)) {
                this.rescue_vehicles = data.rescue_vehicles;
            }
            if (data && Array.isArray(data.rescue_vehicle_assignments)) {
                this.rescue_vehicle_assignments = data.rescue_vehicle_assignments;
            }
            this.renderRescueVehiclesDashboard();
            if (this.selectedIncident) this.updateUnitDropdown();
        });

        this.socket.on('vehicle_updated', (vehicles) => {
            if (Array.isArray(vehicles)) {
                this.rescue_vehicles = vehicles;
                this.renderRescueVehiclesDashboard();
                if (this.selectedIncident) this.updateUnitDropdown();
            } else {
                this.loadRescueVehicles();
            }
        });

        // Initial fetch of pending ID verifications count
        this.updatePendingIdCount();

        // Initial fetch of current weather status
        this.loadWeatherStatus();
    }

    updateNetworkUI(connected) {
        const badge = document.getElementById("server-connection-badge");
        if (connected) {
            badge.className = "status-pill active";
            badge.innerHTML = `<span class="ping-wave"></span><span class="ping-core"></span> WebSocket Active`;
        } else {
            badge.className = "status-pill";
            badge.style.color = "var(--danger)";
            badge.style.backgroundColor = "rgba(239, 68, 68, 0.1)";
            badge.style.borderColor = "rgba(239, 68, 68, 0.15)";
            badge.innerHTML = `<i class="fa-solid fa-cloud-bolt text-danger"></i> Server Offline`;
        }
    }

    async fetchAdminIncidents() {
        const token = this.getAuthToken();
        if (!token) return;

        let endpoint = '';
        if (this.user.type === 'bfp_admin') endpoint = '/api/bfp/incidents';
        else if (this.user.type === 'pnp_admin') endpoint = '/api/pnp/incidents';
        else if (this.user.type === 'mdrrmo_admin') endpoint = '/api/mdrrmo/incidents';
        else if (this.user.type === 'barangay_admin') endpoint = `/api/barangays/${encodeURIComponent(this.user.barangay)}/incidents`;
        else endpoint = '/api/admin/incidents';

        try {
            const [roleRes, sharedRes] = await Promise.all([
                endpoint ? fetch(endpoint, { headers: { 'Authorization': `Bearer ${token}` } }) : Promise.resolve(null),
                fetch('/api/admin/incidents', { headers: { 'Authorization': `Bearer ${token}` } })
            ]);

            if (sharedRes && sharedRes.ok) {
                const sharedData = await sharedRes.json();
                if (Array.isArray(sharedData.incidents)) {
                    this.allIncidents = sharedData.incidents.filter(i => (i.status || '').toLowerCase() !== 'draft' || Boolean(this.normalizeCategory(i)));
                }
            }

            if (roleRes && roleRes.ok) {
                const data = await roleRes.json();
                if (data.incidents) {
                    this.incidents = this.filterIncidents(data.incidents);
                }
            }

            this.renderAll();
        } catch(e) {
            console.error("Failed to fetch admin incidents", e);
        }
        
        // MDRRMO only: Fetch assistance requests
        if (this.user.type === 'mdrrmo_admin') {
            try {
                const res = await fetch("/api/mdrrmo/assistance-requests", {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                const data = await res.json();
                if (data.requests) {
                    this.assistanceRequests = data.requests;
                    this.renderAssistanceRequests();
                }
            } catch (e) {
                console.error("Failed to fetch assistance requests", e);
            }
        }
    }

    renderMdrrmoFloodReports() {
        const tbody = document.getElementById("mdrrmo-flood-reports-tbody");
        const chipsContainer = document.getElementById("mdrrmo-flooded-barangays-chips");
        const countBadge = document.getElementById("mdrrmo-flooded-barangays-count");
        const reports = (this.flood_zones || []).filter(z => !['deleted', 'subsided'].includes(String(z.status || '').toLowerCase()));
        const activeReports = reports.filter(z => !['resolved', 'rejected'].includes(String(z.status || '').toLowerCase()));

        // Render Multi-Barangay Flooded Summary Chips for MDRRMO
        if (chipsContainer || countBadge) {
            const sevRank = { low: 1, moderate: 2, high: 3, critical: 4 };
            const byBrgy = {};
            activeReports.forEach(z => {
                const b = z.barangay || 'Unknown';
                const sev = String(z.severity || 'high').toLowerCase();
                if (!byBrgy[b]) {
                    byBrgy[b] = { barangay: b, count: 0, severity: sev, latestId: z.id };
                }
                byBrgy[b].count += 1;
                if ((sevRank[sev] || 0) > (sevRank[byBrgy[b].severity] || 0)) {
                    byBrgy[b].severity = sev;
                    byBrgy[b].latestId = z.id;
                }
            });
            const brgyList = Object.values(byBrgy);
            if (countBadge) {
                countBadge.textContent = `${brgyList.length} ${brgyList.length === 1 ? 'Barangay' : 'Barangays'} Flooded`;
                countBadge.style.background = brgyList.length > 0 ? '#dc2626' : '#0284c7';
            }
            if (chipsContainer) {
                if (brgyList.length === 0) {
                    chipsContainer.innerHTML = `<span style="font-size: 12px; color: #475569;">No active barangay flood alerts reported.</span>`;
                } else {
                    chipsContainer.innerHTML = brgyList.map(item => {
                        const st = this.getFloodSeverityStyle(item.severity);
                        return `
                            <button type="button" onclick="window.dashFocusFloodZone('${item.latestId}')" style="display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; border: 1.5px solid ${st.color}; background: white; color: ${st.color}; font-size: 12px; font-weight: 800; cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,0.06);">
                                <i class="fa-solid fa-house-flood-water"></i>
                                <span>Brgy. ${item.barangay}</span>
                                <span style="background: ${st.color}; color: white; padding: 1px 6px; border-radius: 999px; font-size: 10px; text-transform: uppercase;">${item.severity} (${item.count})</span>
                            </button>
                        `;
                    }).join('');
                }
            }
        }

        if (!tbody) return;
        if (reports.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8" class="text-center" style="padding: 24px">No barangay flood alerts reported yet.</td></tr>`;
            return;
        }

        const responderOptions = (selected) => {
            const list = this.responders || [];
            let html = `<option value="">-- Unassigned --</option>`;
            list.forEach(r => {
                const isSel = selected && String(selected) === String(r.name);
                html += `<option value="${r.name}" ${isSel ? 'selected' : ''}>${r.name} (${r.type})</option>`;
            });
            return html;
        };

        const statuses = ['Active', 'Under Response', 'Resolved'];

        tbody.innerHTML = reports.map(z => {
            const date = new Date(Number(z.created_at) || Date.now()).toLocaleString();
            const style = this.getFloodSeverityStyle(z.severity);
            const ptsCount = Array.isArray(z.coordinates) ? z.coordinates.length : 0;
            const lat = z.center_lat || (Array.isArray(z.coordinates) && z.coordinates[0] && z.coordinates[0][0]) || 16.1187;
            const lng = z.center_lng || (Array.isArray(z.coordinates) && z.coordinates[0] && z.coordinates[0][1]) || 120.5668;
            const rawStatus = z.status || 'Active';
            const curStatus = statuses.some(s => s.toLowerCase() === rawStatus.toLowerCase()) ? rawStatus : 'Active';
            const statusSelectHtml = statuses.map(s => `<option value="${s}" ${curStatus.toLowerCase() === s.toLowerCase() ? 'selected' : ''}>${s}</option>`).join('');
            const photoHtml = z.photo_url ? `<div style="margin-top:6px;"><img src="${z.photo_url}" class="id-doc-preview-img" style="max-height:48px; border-radius:6px; cursor:pointer; border:1px solid var(--border-color);" title="Click to view attachment" /></div>` : '';

            return `
                <tr>
                    <td style="font-size:12px;">${date}<br><span style="font-size:10px; color:var(--text-muted); font-family:monospace;">${z.device_id || 'WEB-PANEL'}</span></td>
                    <td><strong>Brgy. ${z.barangay}</strong><br><span style="font-size:11px; color:var(--text-secondary);">${z.created_by || 'Official'}</span></td>
                    <td>
                        <div style="font-weight:700; font-size:12px;">${z.location_label || `Brgy. ${z.barangay}`}</div>
                        <div style="font-size:11px; color:var(--text-secondary);">Polygon (${ptsCount} vertices)</div>
                        <button type="button" class="btn btn-secondary" style="margin-top:4px; padding:4px 8px; font-size:11px;" onclick="window.dashFocusFloodZone('${z.id}')">
                            <i class="fa-solid fa-draw-polygon"></i> View Polygon on Map
                        </button>
                    </td>
                    <td><span style="display:inline-block; padding:4px 8px; border-radius:999px; font-size:11px; font-weight:800; background:${style.fillColor}22; color:${style.color}; border:1px solid ${style.color}; text-transform:uppercase;">${z.severity || 'High'}</span></td>
                    <td style="max-width:240px; font-size:12px;">${z.description || ''}${photoHtml}</td>
                    <td>
                        <select id="mdrrmo-flood-status-${z.id}" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border-color); font-size:12px; font-weight:700; min-width:130px;">
                            ${statusSelectHtml}
                        </select>
                        <div style="font-size:10px; color:#16a34a; font-weight:700; margin-top:4px;"><i class="fa-solid fa-check-circle"></i> Kabarangay Notified</div>
                    </td>
                    <td>
                        <select id="mdrrmo-flood-resp-${z.id}" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border-color); font-size:11px; min-width:150px;">
                            ${responderOptions(z.assigned_responder)}
                        </select>
                    </td>
                    <td>
                        <div style="display:flex; flex-direction:column; gap:6px;">
                            <button type="button" class="btn btn-primary" style="padding:6px 10px; font-size:11px;" onclick="window.dashUpdateFloodReport('${z.id}')">
                                <i class="fa-solid fa-floppy-disk"></i> Update / Assign
                            </button>
                            <button type="button" class="btn btn-secondary" style="padding:5px 10px; font-size:11px;" onclick="window.dashPrefillBrgyNotif('${z.barangay}', 'MDRRMO Advisory para sa ${z.location_label || 'Brgy. ' + z.barangay}: Pinapayuhan ang mga residente na mag-ingat at umiwas sa binabahang lugar.')">
                                <i class="fa-solid fa-bullhorn"></i> Follow-up Alert
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    async updateMdrrmoFloodReport(id) {
        const statusEl = document.getElementById(`mdrrmo-flood-status-${id}`);
        const respEl = document.getElementById(`mdrrmo-flood-resp-${id}`);
        const status = statusEl ? statusEl.value : 'Verified';
        const assigned_responder = respEl ? respEl.value : '';
        const token = this.getAuthToken();

        try {
            const res = await fetch(`/api/mdrrmo/flood-reports/${encodeURIComponent(id)}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ status, assigned_responder })
            });
            const data = await res.json();
            if (data.success && data.floodReport) {
                const idx = (this.flood_zones || []).findIndex(z => z.id === id);
                if (idx !== -1) this.flood_zones[idx] = data.floodReport;
                this.renderMdrrmoFloodReports();
                this.renderFloodZonesOnCommandMap();
                alert(`Flood report ${id} updated (${status}).`);
            } else {
                alert("Failed to update flood report: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Failed to update flood report:", e);
            alert("Network error while updating flood report.");
        }
    }

    renderAssistanceRequests() {
        const tbody = document.getElementById("assistance-tbody");
        if (!tbody || !this.assistanceRequests) return;
        
        if (this.assistanceRequests.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8" class="text-center" style="padding: 24px">No assistance requests pending.</td></tr>`;
            return;
        }

        const responderOptions = (selected) => {
            const list = this.responders || [];
            let html = `<option value="">-- Unassigned --</option>`;
            list.forEach(r => {
                const isSel = selected && String(selected) === String(r.name);
                html += `<option value="${r.name}" ${isSel ? 'selected' : ''}>${r.name} (${r.type})</option>`;
            });
            return html;
        };

        const statuses = ['Pending', 'Verified', 'Dispatched', 'Resolved', 'Rejected'];

        tbody.innerHTML = this.assistanceRequests.map(req => {
            const date = new Date(Number(req.created_at) || req.created_at || Date.now()).toLocaleString();
            const hasCoords = req.lat && req.lng;
            const curStatus = req.status || 'Pending';
            const statusSelectHtml = statuses.map(s => `<option value="${s}" ${curStatus.toLowerCase() === s.toLowerCase() ? 'selected' : ''}>${s}</option>`).join('');
            const photoHtml = req.photo_url ? `<div style="margin-top:6px;"><img src="${req.photo_url}" class="id-doc-preview-img" style="max-height:48px; border-radius:6px; cursor:pointer; border:1px solid var(--border-color);" title="Click to view attachment" /></div>` : '';

            return `
                <tr>
                  <td style="font-size:12px;">${date}<br><span style="font-size:10px; color:var(--text-muted); font-family:monospace;">${req.device_id || 'WEB-PANEL'}</span></td>
                  <td><strong>Brgy. ${req.barangay}</strong><br><span style="font-size:11px; color:var(--text-secondary);">${req.requested_by || 'Official'}</span></td>
                  <td><span class="status-pill" style="background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; font-weight:700;">${req.assistance_type || 'Rescue Team'}</span></td>
                  <td>
                    <div style="font-weight:700; font-size:12px;">${req.location_label || `Brgy. ${req.barangay}`}</div>
                    <div style="font-size:11px; color:var(--text-secondary);">Affected: <strong>${req.affected_people || 'N/A'}</strong></div>
                    ${hasCoords ? `<button type="button" class="btn btn-secondary" style="margin-top:4px; padding:4px 8px; font-size:11px;" onclick="window.dashViewMapLocation(${req.lat}, ${req.lng}, '${req.incident_id || req.id}')"><i class="fa-solid fa-location-dot"></i> View on Map</button>` : ''}
                  </td>
                  <td style="max-width:240px; font-size:12px;">${req.description || ''}${photoHtml}</td>
                  <td>
                    <select id="mdrrmo-assist-status-${req.id}" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border-color); font-size:12px; font-weight:700; min-width:120px;">
                        ${statusSelectHtml}
                    </select>
                  </td>
                  <td>
                    <select id="mdrrmo-assist-resp-${req.id}" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border-color); font-size:11px; min-width:150px;">
                        ${responderOptions(req.assigned_responder)}
                    </select>
                  </td>
                  <td>
                    <div style="display:flex; flex-direction:column; gap:6px;">
                      <button type="button" class="btn btn-primary" style="padding:6px 10px; font-size:11px;" onclick="window.dashUpdateAssistanceRequest('${req.id}')">
                        <i class="fa-solid fa-floppy-disk"></i> Update Status / Assign
                      </button>
                      ${req.incident_id ? `<button type="button" class="btn btn-secondary" style="padding:5px 10px; font-size:11px; background:#eff6ff; color:#1d4ed8; border-color:#93c5fd; font-weight:700;" onclick="window.dashOpenIncidentChat('${req.incident_id}')"><i class="fa-solid fa-comments"></i> Chat with Brgy. ${req.barangay}</button>` : ''}
                      <button type="button" class="btn btn-secondary" style="padding:5px 10px; font-size:11px;" onclick="window.dashPrefillBrgyNotif('${req.barangay}', 'MDRRMO Update para sa Brgy. ${req.barangay}: Natanggap na ang inyong kahilingan (${req.assistance_type || 'Assistance'}).')">
                        <i class="fa-solid fa-bullhorn"></i> Notify Barangay
                      </button>
                    </div>
                  </td>
                </tr>
            `;
        }).join('');
    }

    async updateMdrrmoAssistanceRequest(id) {
        const statusEl = document.getElementById(`mdrrmo-assist-status-${id}`);
        const respEl = document.getElementById(`mdrrmo-assist-resp-${id}`);
        const status = statusEl ? statusEl.value : 'Verified';
        const assigned_responder = respEl ? respEl.value : '';
        const token = this.getAuthToken();

        try {
            const res = await fetch(`/api/mdrrmo/assistance-requests/${encodeURIComponent(id)}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ status, assigned_responder })
            });
            const data = await res.json();
            if (data.success && data.request) {
                const idx = (this.assistanceRequests || []).findIndex(r => r.id === id);
                if (idx !== -1) this.assistanceRequests[idx] = data.request;
                this.renderAssistanceRequests();
                alert(`Assistance request ${id} updated (${status}).`);
            } else {
                alert("Failed to update assistance request: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Failed to update assistance request:", e);
            alert("Network error while updating assistance request.");
        }
    }

    prefillMdrrmoBrgyNotification(barangay, defaultMsg) {
        const brgyInput = document.getElementById("mdrrmo-notif-barangay");
        const titleInput = document.getElementById("mdrrmo-notif-title");
        const msgInput = document.getElementById("mdrrmo-notif-message");
        if (brgyInput && barangay) brgyInput.value = barangay;
        if (titleInput && !titleInput.value) titleInput.value = `MDRRMO Advisory — Brgy. ${barangay}`;
        if (msgInput && defaultMsg) msgInput.value = defaultMsg;
        if (msgInput) msgInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    async handleSendMdrrmoBarangayNotification() {
        const brgyInput = document.getElementById("mdrrmo-notif-barangay");
        const titleInput = document.getElementById("mdrrmo-notif-title");
        const sevInput = document.getElementById("mdrrmo-notif-severity");
        const msgInput = document.getElementById("mdrrmo-notif-message");

        const barangay = brgyInput ? brgyInput.value.trim() : "";
        const title = titleInput ? titleInput.value.trim() : "";
        const severity = sevInput ? sevInput.value : "warning";
        const message = msgInput ? msgInput.value.trim() : "";

        if (!barangay || !message) {
            alert("Please specify the target barangay and notification message.");
            return;
        }

        const token = this.getAuthToken();
        try {
            const res = await fetch("/api/mdrrmo/community-notifications", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                },
                body: JSON.stringify({ barangay, title, severity, message })
            });
            const data = await res.json();
            if (data.success) {
                alert(`Community notification sent to Barangay ${barangay}.`);
                if (msgInput) msgInput.value = "";
            } else {
                alert("Failed to send notification: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Failed to send community notification:", e);
            alert("Network error while sending community notification.");
        }
    }

    renderAll() {
        this.initMap();
        if (this.map) {
            this.updateRespondersOnMap();
            this.renderFloodZonesOnCommandMap();
        }
        this.renderFloodZonesOnDrawMap();
        this.renderActiveFloodZonesList();
        this.renderMdrrmoFloodReports();
        this.renderAssistanceRequests();
        this.renderLogsTable();
        this.renderHistoryRecords();
        this.renderRespondersGrid();
        this.renderRescueVehiclesDashboard();
        this.renderBroadcastArchive();
        this.updateAnalytics();
    }

    

    

    showIncidentManagementPanels() {
        const detailsSidebar = document.getElementById("details-sidebar");
        const mapGrid = document.getElementById("map-layout-grid") || document.querySelector(".map-layout-grid");
        if (detailsSidebar) detailsSidebar.classList.remove("hidden");
        if (mapGrid) mapGrid.classList.add("has-selected-incident");
        [60, 180, 320].forEach(delay => {
            setTimeout(() => {
                if (this.map) this.map.invalidateSize();
            }, delay);
        });
    }

    deselectIncident() {
        this.selectedIncident = null;

        const detailsSidebar = document.getElementById("details-sidebar");
        const mapGrid = document.getElementById("map-layout-grid") || document.querySelector(".map-layout-grid");
        const chatCard = document.getElementById("dispatcher-chat-card") || document.querySelector(".sidebar-card.chat-card");
        const chatContainer = document.getElementById("dispatcher-chat-container");
        const btnMaxChat = document.getElementById("btn-maximize-chat");

        if (mapGrid && mapGrid.classList.contains("chat-workspace-mode")) {
            mapGrid.classList.remove("chat-workspace-mode");
            if (chatCard && chatContainer) chatCard.appendChild(chatContainer);
            if (btnMaxChat) {
                const icon = btnMaxChat.querySelector("i");
                if (icon) {
                    icon.classList.remove("fa-compress");
                    icon.classList.add("fa-expand");
                }
            }
        }

        if (chatContainer) chatContainer.style.display = "none";
        if (chatCard) chatCard.style.display = "none";
        if (detailsSidebar) detailsSidebar.classList.add("hidden");
        if (mapGrid) mapGrid.classList.remove("has-selected-incident");

        if (this.statusSelector) this.statusSelector.disabled = true;
        if (this.unitSelector) {
            this.unitSelector.innerHTML = '<option value="">-- No Incident Selected --</option>';
            this.unitSelector.disabled = true;
        }
        if (this.vehicleSelector) {
            this.vehicleSelector.innerHTML = '<option value="">-- No Incident Selected --</option>';
            this.vehicleSelector.disabled = true;
        }
        if (this.dispatchBtn) this.dispatchBtn.disabled = true;

        const detailsBox = document.getElementById("incident-details-box");
        if (detailsBox) {
            detailsBox.innerHTML = `
                <i class="fa-solid fa-location-crosshairs"></i>
                <p>Select an incident marker from the map or logs list to manage dispatcher controls.</p>
            `;
        }

        if (this.map) {
            this.map.closePopup();
            Object.entries(this.incidentMarkers).forEach(([id, m]) => {
                const incident = this.incidents.find(i => i.id === id);
                if (!incident) return;
                const stLower = (incident.status || '').toLowerCase();
                const isBrgyActive = this.user && this.user.type === 'barangay_admin' && ['pending', 'new', 'acknowledged', 'dispatching'].includes(stLower);
                if (stLower === 'pending' || stLower === 'new' || isBrgyActive) {
                    if (!this.map.hasLayer(m)) {
                        m.addTo(this.map);
                    }
                    const color = stLower === 'new' ? '#ef4444' : '#f59e0b';
                    const defaultIcon = L.divIcon({
                        className: `incident-pin inc-${incident.id}`,
                        html: `<div style="color: ${color}; font-size: 32px; text-shadow: 0 3px 5px rgba(0,0,0,0.5); text-align: center;"><i class="fa-solid fa-location-dot"></i></div>`,
                        iconAnchor: [11, 32],
                        popupAnchor: [0, -32]
                    });
                    m.setIcon(defaultIcon);
                } else {
                    if (this.map.hasLayer(m)) {
                        this.map.removeLayer(m);
                    }
                }
            });
        }

        [60, 180, 320].forEach(delay => {
            setTimeout(() => {
                if (this.map) this.map.invalidateSize();
            }, delay);
        });
    }

    initMap() {
        if (this.map) return;

        setTimeout(() => {
            this.map = L.map('command-map', { attributionControl: false }).setView([POZORRUBIO_PLAZA.lat, POZORRUBIO_PLAZA.lng], 14);

            this.mapTileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
            this.mapTileLayer.addTo(this.map);

            // Restore saved map type or default to standard
            const savedType = localStorage.getItem("alerto_admin_map_type") || "standard";
            this.setMapType(savedType);

            // Setup Map Settings Control
            this.setupMapControls(savedType);

            // Stationary landmarks (RHU, fire station, police station, hospital)
            LANDMARKS.forEach(lm => {
                let color = "#3b82f6";
                if (lm.type === "fire") color = "#f59e0b";
                if (lm.type === "medical") color = "#ef4444";
                
                const dot = L.divIcon({
                    className: 'landmark-dot-marker',
                    html: `<div style="background-color:${color}; border:2.5px solid #fff; border-radius:50%; width:16px; height:16px; box-shadow:0 2px 4px rgba(0,0,0,0.5);" title="${lm.name}"></div>`,
                    iconSize: [16, 16]
                });
                
                L.marker([lm.lat, lm.lng], { icon: dot })
                    .bindPopup(`<b>${lm.name}</b><br>Type: ${lm.type.toUpperCase()}`)
                    .addTo(this.map);
            });

            // Active incidents
            this.incidents.forEach(inc => {
                if (inc.status !== 'resolved') {
                    this.plotIncidentMarker(inc);
                }
            });

            // Responders
            this.updateRespondersOnMap();
            
            // Water Devices
            this.water_devices.forEach(wd => {

                const wdIcon = L.divIcon({
                    className: 'water-device-marker',
                    html: `<div style="background-color:blue; border:2.5px solid #fff; border-radius:50%; width:16px; height:16px; box-shadow:0 2px 4px rgba(0,0,0,0.5);" title="${wd.name}"></div>`,
                    iconSize: [16, 16]
                });
                
                L.marker([wd.lat, wd.lng], { icon: wdIcon })
                    .bindPopup(`<b>${wd.name}</b><br>Type: ${wd.type.toUpperCase()}<br>Status: ${wd.status}`)
                    .addTo(this.map);
            });
        }, 100);
    }

    plotIncidentMarker(inc) {
        if (this.incidentMarkers[inc.id]) return;
        if (inc.category === 'Hardware Emergency') return; // Do not plot hardware emergencies on the map
        
        let color = inc.status === 'new' ? '#ef4444' : '#f59e0b';
        
        const pinIcon = L.divIcon({
            className: `incident-pin inc-${inc.id}`,
            html: `<div style="color: ${color}; font-size: 32px; text-shadow: 0 3px 5px rgba(0,0,0,0.5); text-align: center;"><i class="fa-solid fa-location-dot"></i></div>`,
            iconAnchor: [11, 32],
            popupAnchor: [0, -32]
        });

        let manageBtnHTML = '';
        if (inc.status !== 'resolved' && inc.status !== 'cancelled') {
            manageBtnHTML = `<br><button class="btn btn-danger btn-block" style="margin-top:6px; font-size:10px; padding:3px;" onclick="window.dashSelectIncident('${inc.id}')">Manage Alert</button>`;
        }
        
        const marker = L.marker([inc.lat, inc.lng], { icon: pinIcon })
            .bindPopup(`<b>${(inc.category || 'Draft').toUpperCase()} INCIDENT</b><br>${inc.details}${manageBtnHTML}`);

        marker.on('click', () => {
            if (inc.status !== 'resolved' && inc.status !== 'cancelled' && inc.status !== 'closed') {
                this.selectIncidentForDispatch(inc.id);
            }
        });
            
        if (this.selectedIncident) {
            if (this.selectedIncident.id === inc.id) {
                marker.addTo(this.map);
            }
        } else {
            const isBrgyActive = this.user && this.user.type === 'barangay_admin' && ['pending', 'new', 'acknowledged', 'dispatching'].includes((inc.status || '').toLowerCase());
            if (inc.status === 'pending' || inc.status === 'new' || isBrgyActive) {
                marker.addTo(this.map);
            }
        }

        this.incidentMarkers[inc.id] = marker;
        
        window.dashSelectIncident = (id) => this.selectIncidentForDispatch(id);
    }

    updateRespondersOnMap() {
        this.responders.forEach(r => {
            if (this.responderMarkers[r.id]) {
                this.map.removeLayer(this.responderMarkers[r.id]);
            }

            let color = "#3b82f6"; // PNP
            if (r.type === "medical") color = "#ef4444";
            if (r.type === "fire") color = "#f59e0b";

            let repIconHTML = `<div style="background-color:${color}; width:20px; height:20px; border-radius:50%; border:2px solid #fff; box-shadow:0 2px 5px rgba(0,0,0,0.3); display:flex; align-items:center; justify-content:center;" title="${r.name} (${r.status})">
                <i class="fa-solid ${r.icon || 'fa-car-side'}" style="color:white; font-size:10px;"></i>
            </div>`;

            const repIcon = L.divIcon({
                className: `responder-vehicle rep-${r.id}`,
                html: repIconHTML,
                iconAnchor: [14, 14]
            });

            const marker = L.marker([r.lat, r.lng], { icon: repIcon })
                .bindPopup(`<b>${r.name}</b><br>Status: ${r.status.toUpperCase()}`)
                .addTo(this.map);

            this.responderMarkers[r.id] = marker;
        });
    }

    async openIncidentChat(incidentId) {
        if (!incidentId) return;
        let inc = (this.incidents || []).find(i => String(i.id) === String(incidentId));
        if (!inc) {
            await this.fetchAdminIncidents();
            inc = (this.incidents || []).find(i => String(i.id) === String(incidentId))
                || (this.allIncidents || []).find(i => String(i.id) === String(incidentId));
            if (inc && !(this.incidents || []).some(i => String(i.id) === String(inc.id))) {
                this.incidents.unshift(inc);
            }
        }
        if (!inc) {
            alert("Could not locate linked incident for chat yet. Please refresh and try again.");
            return;
        }
        this.selectIncidentForDispatch(inc.id);
        setTimeout(() => {
            const input = document.getElementById("admin-chat-input");
            if (input) input.focus();
            const feed = document.getElementById("dispatcher-chat-feed");
            if (feed) feed.scrollTop = feed.scrollHeight;
        }, 250);
    }

    showIncomingChatToast(msg, inc) {
        let toast = document.getElementById("admin-incoming-chat-toast");
        if (!toast) {
            toast = document.createElement("div");
            toast.id = "admin-incoming-chat-toast";
            toast.style.cssText = "position:fixed; bottom:24px; right:24px; z-index:10060; max-width:360px; background:#0f172a; color:#ffffff; padding:14px 16px; border-radius:14px; box-shadow:0 12px 30px rgba(15,23,42,0.35); border-left:4px solid #3b82f6; display:flex; flex-direction:column; gap:8px; font-family:inherit;";
            document.body.appendChild(toast);
        }
        const senderLabel = this.getChatSenderDisplayLabel(msg, inc);
        const preview = msg.message_content
            ? msg.message_content.slice(0, 90)
            : (msg.media_url ? "Sent a media attachment" : "New message");
        toast.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                <strong style="font-size:13px; color:#60a5fa;"><i class="fa-solid fa-comments"></i> ${senderLabel}</strong>
                <button type="button" onclick="this.closest('#admin-incoming-chat-toast').remove()" style="background:none; border:none; color:#94a3b8; cursor:pointer; font-size:14px;">&times;</button>
            </div>
            <div style="font-size:12px; color:#e2e8f0; line-height:1.4;">${preview.replace(/</g, '&lt;')}</div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:2px;">
                <span style="font-size:10px; color:#94a3b8; font-family:monospace;">${inc.id}</span>
                <button type="button" onclick="window.dashOpenIncidentChat('${inc.id}'); this.closest('#admin-incoming-chat-toast').remove();" style="background:#2563eb; color:white; border:none; padding:6px 12px; border-radius:8px; font-size:11px; font-weight:700; cursor:pointer;">
                    <i class="fa-solid fa-reply"></i> Open Chat
                </button>
            </div>
        `;
        clearTimeout(this._chatToastTimer);
        this._chatToastTimer = setTimeout(() => {
            if (toast && toast.parentNode) toast.remove();
        }, 9000);
    }

    selectIncidentForDispatch(id) {
        const inc = this.incidents.find(i => i.id === id) || (this.allIncidents || []).find(i => i.id === id);
        if (!inc) return;

        // Barangay accounts cannot manage resolved, closed, or cancelled reports
        if (this.user && this.user.type === 'barangay_admin') {
            const st = String(inc.status || '').trim().toLowerCase();
            if (['resolved', 'closed', 'cancelled', 'canceled'].includes(st)) {
                return;
            }
        }

        this.selectedIncident = inc;
        this.showIncidentManagementPanels();
        
        const detailsContainer = document.getElementById("incident-details-box");
        const time = new Date(inc.createdAt).toLocaleTimeString();
        
        if (this.user && this.user.type === 'barangay_admin') {
            const incDate = new Date(inc.createdAt);
            const dateFormatted = isNaN(incDate) ? 'Unknown Date' : `${incDate.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })} • ${incDate.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
            const coordsFormatted = (inc.lat && inc.lng) ? `${Number(inc.lat).toFixed(6)}, ${Number(inc.lng).toFixed(6)}` : 'No GPS';
            const locationDisplay = [inc.barangay ? `Barangay ${inc.barangay}` : '', inc.address].filter(Boolean).join(', ') || 'Pozorrubio, Pangasinan';
            const descriptionText = inc.details || inc.description || 'No emergency description provided.';

            let mediaItems = [];
            if (Array.isArray(inc.media)) {
                mediaItems = inc.media;
            } else if (typeof inc.media === 'string') {
                try {
                    const parsed = JSON.parse(inc.media);
                    if (Array.isArray(parsed)) mediaItems = parsed;
                    else if (parsed) mediaItems = [parsed];
                } catch(e) {
                    if (inc.media.trim()) mediaItems = [inc.media.trim()];
                }
            }

            let attachmentsHtml = '';
            if (mediaItems.length > 0) {
                attachmentsHtml = '<div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px;">';
                mediaItems.forEach(item => {
                    const src = (typeof item === 'string') ? item : (item.url || item.data || item.path || '');
                    if (!src) return;
                    const finalSrc = src.startsWith('http') || src.startsWith('data:') ? src : `${window.SERVER_URL || ''}${src}`;
                    const isVideo = (item.type === 'video') || (typeof src === 'string' && src.match(/\.(mp4|webm|mov|3gp|mkv|avi)$/i));
                    if (isVideo) {
                        attachmentsHtml += `<video src="${finalSrc}" class="feedback-media-img" style="width: 70px; height: 70px; border-radius: 6px; object-fit: cover; border: 1px solid var(--border-color); cursor: pointer;" title="Click to view full video"></video>`;
                    } else {
                        attachmentsHtml += `<img src="${finalSrc}" class="feedback-media-img" style="width: 70px; height: 70px; border-radius: 6px; object-fit: cover; border: 1px solid var(--border-color); cursor: pointer;" alt="Attachment" title="Click to view full image" />`;
                    }
                });
                attachmentsHtml += '</div>';
            } else {
                attachmentsHtml = '<span style="color: var(--text-muted); font-size: 12px; font-style: italic;">No attachments</span>';
            }

            const statusClass = (inc.status || 'pending').toLowerCase();
            const isPending = statusClass === 'pending' || statusClass === 'new';
            const isAssistReq = this.isBarangayAssistanceIncident(inc);

            detailsContainer.innerHTML = `
                <div class="incident-summary-card" style="padding: 12px; font-size: 13px;">
                    <div class="summary-row" style="margin-bottom: 6px;">
                        <span class="summary-label" style="font-weight: 600;">Incident ID:</span>
                        <span class="summary-val font-mono" style="font-weight: 700; color: var(--primary);">${inc.id}</span>
                    </div>
                    <div class="summary-row" style="margin-bottom: 6px;">
                        <span class="summary-label" style="font-weight: 600;">Category:</span>
                        <span class="badge" style="background: ${isAssistReq ? '#dc2626' : '#059669'}; color: white; padding: 2px 8px; border-radius: 4px; font-weight: 700; font-size: 11px;">${isAssistReq ? 'MDRRMO ASSISTANCE' : 'BARANGAY'}</span>
                    </div>
                    <div class="summary-row" style="margin-bottom: 6px;">
                        <span class="summary-label" style="font-weight: 600;">Status:</span>
                        <span class="pills-badge badge-${statusClass}" style="font-weight: 700; text-transform: uppercase;">${inc.status || 'pending'}</span>
                    </div>
                    <div class="summary-row" style="margin-bottom: 6px;">
                        <span class="summary-label" style="font-weight: 600;">${isAssistReq ? 'Requested By:' : 'Resident / User:'}</span>
                        <span class="summary-val" style="font-weight: 600;">${inc.reporter || 'Unknown'} ${inc.reporterPhone ? `<span style="color:var(--text-muted); font-weight: 400; font-size: 12px;">(${inc.reporterPhone})</span>` : ''}</span>
                    </div>
                    <div class="summary-row" style="margin-bottom: 6px;">
                        <span class="summary-label" style="font-weight: 600;">Date & Time:</span>
                        <span class="summary-val" style="color: var(--text-secondary);">${dateFormatted}</span>
                    </div>
                    <div class="summary-row" style="margin-bottom: 6px; align-items: flex-start;">
                        <span class="summary-label" style="font-weight: 600;">Location:</span>
                        <span class="summary-val" style="text-align: right; line-height: 1.3;">
                            <span style="font-weight: 600; color: var(--text-primary);">${locationDisplay}</span><br>
                            <span class="font-mono" style="font-size: 11px; color: var(--text-muted);"><i class="fa-solid fa-map-pin"></i> ${coordsFormatted}</span>
                        </span>
                    </div>
                    <div style="margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border-color);">
                        <span class="summary-label" style="font-weight: 600; display: block; margin-bottom: 4px;">Emergency Description:</span>
                        <div style="background: var(--bg-tertiary); padding: 8px 10px; border-radius: 6px; color: var(--text-primary); font-size: 12px; line-height: 1.4; max-height: 85px; overflow-y: auto;">
                            ${descriptionText}
                        </div>
                    </div>
                    <div style="margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border-color);">
                        <span class="summary-label" style="font-weight: 600; display: block; margin-bottom: 4px;">Attachments:</span>
                        ${attachmentsHtml}
                    </div>
                    ${isAssistReq ? `
                    <div style="margin-top: 8px; padding: 7px 10px; background: #eff6ff; border: 1px solid #93c5fd; border-radius: 6px; color: #1e40af; font-size: 11px; font-weight: 600; text-align: center;">
                        <i class="fa-solid fa-comments"></i> Live coordination with MDRRMO Command Center — use Direct Chat below
                    </div>
                    ` : (isPending ? `
                    <div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border-color);">
                        <button id="btn-brgy-ack-action" class="btn btn-warning btn-block" style="padding: 7px 12px; font-weight: 600; font-size: 12px; display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%; cursor: pointer;" onclick="window.commandDashboard.acknowledgeIncident('${inc.id}')">
                            <i class="fa-solid fa-check-double"></i> Acknowledge Report
                        </button>
                    </div>
                    ` : (statusClass === 'acknowledged' ? `
                    <div style="margin-top: 8px; padding: 5px 8px; background: #ecfdf5; border: 1px solid #10b981; border-radius: 6px; color: #065f46; font-size: 11px; font-weight: 600; text-align: center;">
                        <i class="fa-solid fa-circle-check"></i> Report Acknowledged by Barangay
                    </div>
                    ` : ''))}
                </div>
            `;
            detailsContainer.style.maxHeight = "380px";
        } else {
            detailsContainer.innerHTML = `
                <div class="incident-summary-card">
                    <div class="summary-row">
                        <span class="summary-label">Incident ID:</span>
                        <span class="summary-val font-mono">${inc.id}</span>
                    </div>
                    <div class="summary-row">
                        <span class="summary-label">Category:</span>
                        <span class="summary-val uppercase">${inc.category || 'Draft'}</span>
                    </div>
                    <div class="summary-row">
                        <span class="summary-label">Status:</span>
                        <span class="pills-badge badge-${inc.status}">${inc.status}</span>
                    </div>
                    ${inc.status === 'dispatching' && inc.responseProgress ? `
                    <div class="summary-row">
                        <span class="summary-label">Progress:</span>
                        <span class="summary-val text-primary uppercase font-bold">${inc.responseProgress.replace(/_/g, ' ')}</span>
                    </div>
                    ` : ''}
                    <div class="summary-row">
                        <span class="summary-label">Reporter:</span>
                        <span class="summary-val">${inc.reporter}</span>
                    </div>
                    <div class="summary-row">
                        <span class="summary-label">Time Logged:</span>
                        <span class="summary-val">${time}</span>
                    </div>
                </div>
            `;
        }

        this.renderDispatcherChat(inc);

        this.updateUnitDropdown();
        
        const mapTab = document.querySelector("[data-tab='map']");
        if (!mapTab.classList.contains("active")) {
            mapTab.click();
        }
        
        setTimeout(() => {
            if (this.map) {
                this.map.invalidateSize();
                this.map.flyTo([inc.lat, inc.lng], 18, { animate: true, duration: 1.5 });
                
                // Hide other markers to focus on selected incident
                Object.entries(this.incidentMarkers).forEach(([id, m]) => {
                    m.unbindTooltip();
                    if (id !== inc.id) {
                        if (this.map.hasLayer(m)) {
                            this.map.removeLayer(m);
                        }
                    } else {
                        if (!this.map.hasLayer(m)) {
                            m.addTo(this.map);
                        }
                    }
                });

                const marker = this.incidentMarkers[inc.id];
                if (marker) {
                    const locIcon = L.divIcon({
                        className: 'custom-location-pin',
                        html: '<div style="color: #e11d48; font-size: 42px; text-shadow: 0 4px 6px rgba(0,0,0,0.4);"><i class="fa-solid fa-location-dot"></i></div>',
                        iconAnchor: [15, 42],
                        popupAnchor: [0, -42]
                    });
                    marker.setIcon(locIcon);
                    
                    const setPopupAddress = (address) => {
                        marker.bindPopup(`
                            <div style="max-width: 250px; white-space: normal; text-align: center; font-family: 'Inter', sans-serif; padding: 5px;">
                                <div style="background: #eef2ff; color: #4f46e5; padding: 4px 8px; border-radius: 4px; font-size: 10px; font-weight: 800; display: inline-block; margin-bottom: 6px; text-transform: uppercase;">User Location Detected</div><br>
                                <span style="font-size: 12px; font-weight: 600; color: #1e293b;">${address}</span>
                            </div>
                        `, {
                            offset: [0, -32],
                            closeButton: false
                        }).openPopup();
                    };

                    if (window.BarangayService && typeof window.BarangayService.resolveLocation === 'function') {
                        window.BarangayService.resolveLocation(inc.lat, inc.lng)
                            .then(loc => {
                                const address = loc.formattedAddress || `${inc.barangay || 'Pozorrubio'}, Pozorrubio, Pangasinan`;
                                setPopupAddress(address);
                            })
                            .catch(err => {
                                console.error("BarangayService geocoding failed, falling back", err);
                                const fallbackAddr = inc.barangay ? `${inc.barangay}, Pozorrubio, Pangasinan` : "Pozorrubio, Pangasinan";
                                setPopupAddress(fallbackAddr);
                            });
                    } else if (inc.barangay) {
                        setPopupAddress(`${inc.barangay}, Pozorrubio, Pangasinan`);
                    } else {
                        fetch(`/api/geocode/reverse?lat=${inc.lat}&lng=${inc.lng}`)
                            .then(res => res.json())
                            .then(data => {
                                setPopupAddress(data.formattedAddress || "Pozorrubio, Pangasinan");
                            })
                            .catch(() => setPopupAddress("Pozorrubio, Pangasinan"));
                    }
                }
            }
        }, 150);
    }

    getAvatarHtml(profileImage, gender, size = 32) {
        if (profileImage && profileImage.trim() !== '') {
            const url = profileImage.startsWith('http') ? profileImage : `${window.SERVER_URL || ''}${profileImage}`;
            return `<img src="${url}" style="width: ${size}px; height: ${size}px; border-radius: 50%; object-fit: cover; box-shadow: 0 2px 5px rgba(0,0,0,0.1); flex-shrink: 0;" />`;
        }
        const g = (gender || '').toLowerCase();
        let color = '#ced4da';
        if (g === 'male') color = '#4dabf7';
        else if (g === 'female') color = '#f06595';
        
        return `<div style="width: ${size}px; height: ${size}px; border-radius: 50%; background: ${color}; display: flex; justify-content: center; align-items: center; box-shadow: 0 2px 5px rgba(0,0,0,0.1); flex-shrink: 0;">
            <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" style="width: 100%; height: 100%; border-radius: 50%;"><circle cx="50" cy="50" r="50" fill="${color}"/><circle cx="50" cy="40" r="18" fill="#fff"/><path d="M22 90 Q50 55 78 90" stroke="#fff" stroke-width="8" fill="none" stroke-linecap="round"/></svg>
        </div>`;
    }

    isMessageFromCurrentViewer(msg) {
        if (!msg) return false;
        const roleStr = String(msg.sender_role || '').trim();
        const roleLower = roleStr.toLowerCase();
        const isMsgFromCitizen = roleLower === 'citizen app' || roleLower === 'citizen' || !roleStr;
        const viewerIsBrgy = Boolean(this.user && this.user.type === 'barangay_admin');
        if (isMsgFromCitizen) {
            // Auto-seeded initial message on Barangay Assistance Requests originates from the Barangay
            if (viewerIsBrgy && this.selectedIncident && this.isBarangayAssistanceIncident(this.selectedIncident)) {
                return true;
            }
            return false;
        }
        const isMsgFromBarangay = roleLower.startsWith('barangay') || roleLower.startsWith('brgy');
        if (viewerIsBrgy) {
            return isMsgFromBarangay;
        }
        return !isMsgFromBarangay;
    }

    getChatSenderDisplayLabel(msg, inc = null) {
        const roleStr = String((msg && msg.sender_role) || '').trim();
        const roleLower = roleStr.toLowerCase();
        const targetInc = inc || this.selectedIncident;
        if (roleLower === 'citizen app' || roleLower === 'citizen' || !roleStr) {
            if (targetInc && this.isBarangayAssistanceIncident(targetInc)) {
                return targetInc.barangay ? `Barangay ${targetInc.barangay}` : (targetInc.reporter || 'Barangay Official');
            }
            return (targetInc && targetInc.reporter) ? targetInc.reporter.split(' ')[0] : 'Citizen';
        }
        if (roleLower === 'command center') {
            return 'MDRRMO Command Center';
        }
        return roleStr;
    }

    buildMessageHtml(msg) {
        if (!msg) return '';
        const roleStr = String(msg.sender_role || '').trim();
        const roleLower = roleStr.toLowerCase();
        const isMsgFromCitizen = roleLower === 'citizen app' || roleLower === 'citizen' || !roleStr;
        const isMsgFromBarangay = roleLower.startsWith('barangay') || roleLower.startsWith('brgy');
        const isOutgoing = this.isMessageFromCurrentViewer(msg);
        const bubbleClass = isOutgoing ? 'chat-outgoing' : 'chat-incoming';

        let avatarHtml = '';
        if (!isOutgoing) {
            if (isMsgFromCitizen) {
                avatarHtml = this.getAvatarHtml(msg.sender_profile_image || (this.selectedIncident ? this.selectedIncident.profile_image : null), msg.sender_gender || (this.selectedIncident ? this.selectedIncident.gender : null), 32);
            } else if (isMsgFromBarangay) {
                avatarHtml = `<div style="width: 32px; height: 32px; border-radius: 50%; background: #059669; color: #fff; display: flex; justify-content: center; align-items: center; font-size: 14px; flex-shrink: 0; box-shadow: 0 2px 5px rgba(0,0,0,0.12);" title="${roleStr}"><i class="fa-solid fa-landmark"></i></div>`;
            } else {
                avatarHtml = `<div style="width: 32px; height: 32px; border-radius: 50%; background: #dc2626; color: #fff; display: flex; justify-content: center; align-items: center; font-size: 14px; flex-shrink: 0; box-shadow: 0 2px 5px rgba(0,0,0,0.12);" title="MDRRMO Command Center"><i class="fa-solid fa-shield-halved"></i></div>`;
            }
        }

        let tsHtml = '';
        if (msg.timestamp) {
            const d = new Date(Number(msg.timestamp));
            if (!isNaN(d.getTime())) {
                tsHtml = `<div style="font-size: 10px; opacity: 0.75; text-align: ${isOutgoing ? 'right' : 'left'}; margin-top: 6px;">${d.toLocaleDateString('en-US', {month: 'short', day: '2-digit', year: 'numeric'})} &bull; ${d.toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'})}</div>`;
            }
        }

        let mediaHtml = '';
        if (msg.media_url) {
            const mediaSrc = msg.media_url.startsWith('http') ? msg.media_url : `${window.SERVER_URL || ''}${msg.media_url}`;
            const isVideo = msg.message_type === 'video' || (msg.media_url && msg.media_url.match(/\.(mp4|webm|mov|3gp|mkv|avi)$/i));
            if (isVideo) {
                mediaHtml = `<video src="${mediaSrc}" style="max-width: 280px; max-height: 250px; border-radius: 8px; margin-bottom: 6px; display: block; background: #000; cursor: pointer;" controls playsinline preload="metadata"></video>`;
            } else {
                mediaHtml = `<img src="${mediaSrc}" style="max-width: 280px; max-height: 250px; border-radius: 8px; margin-bottom: 6px; display: block; cursor: pointer;" alt="Chat attachment" />`;
            }
        }

        let contentHtml = '';
        if (msg.message_content && msg.message_content.trim() !== '') {
            const escaped = msg.message_content
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/\n/g, '<br>');
            contentHtml = `<div style="word-break: break-word; line-height: 1.4;">${escaped}</div>`;
        }

        if (!mediaHtml && !contentHtml) {
            return '';
        }

        const bubbleHtml = `<div class="chat-bubble ${bubbleClass}" style="${(!contentHtml && mediaHtml) ? 'background: transparent; padding: 0; box-shadow: none;' : ''}">${mediaHtml}${contentHtml}${tsHtml}</div>`;
        const senderLabel = this.getChatSenderDisplayLabel(msg);

        if (isOutgoing) {
            return `
                <div class="chat-message-row" style="display: flex; flex-direction: column; align-items: flex-end; align-self: flex-end; margin-top: 10px; max-width: 85%;">
                    <span style="font-size: 11px; color: var(--text-secondary); font-weight: 600; margin-bottom: 2px; margin-right: 2px;">${senderLabel}</span>
                    ${bubbleHtml}
                </div>
            `;
        } else {
            return `
                <div class="chat-message-row" style="display: flex; gap: 8px; align-items: flex-start; align-self: flex-start; margin-top: 10px; max-width: 85%;">
                    <div>${avatarHtml}</div>
                    <div style="display: flex; flex-direction: column; align-items: flex-start;">
                        <span style="font-size: 12px; color: var(--text-secondary); font-weight: 600; margin-bottom: 2px; margin-left: 2px;">${senderLabel}</span>
                        ${bubbleHtml}
                    </div>
                </div>
            `;
        }
    }

    async renderDispatcherChat(inc) {
        const chatContainer = document.getElementById("dispatcher-chat-container");
        const chatFeed = document.getElementById("dispatcher-chat-feed");
        const commsActions = document.getElementById("admin-comms-actions");
        const chatInputGroup = chatContainer ? chatContainer.querySelector(".chat-input-group") : null;
        
        if (!chatContainer || !chatFeed) return;

        const chatCard = document.getElementById("dispatcher-chat-card");
        if (chatCard) chatCard.style.display = "block";
        chatContainer.style.display = "flex";
        
        const isClosed = inc.status === 'resolved' || inc.status === 'cancelled';
        if (commsActions) {
            commsActions.style.display = isClosed ? "none" : "flex";
        }
        if (chatInputGroup) {
            chatInputGroup.style.display = isClosed ? "none" : "flex";
        }
        const chatInputEl = document.getElementById("admin-chat-input");
        if (chatInputEl) {
            if (this.isBarangayAssistanceIncident(inc)) {
                chatInputEl.placeholder = (this.user && this.user.type === 'barangay_admin')
                    ? "Message MDRRMO Command Center..."
                    : `Message Brgy. ${inc.barangay || 'Official'}...`;
            } else {
                chatInputEl.placeholder = "Message citizen...";
            }
        }
        
        let newFeedHtml = "";

        const firstName = inc.reporter ? inc.reporter.split(' ')[0] : 'Citizen';
        const defaultAvatarHtml = this.getAvatarHtml(inc.profile_image, inc.gender, 32);

        // Parse legacy details
        const notesArr = (inc.details || "").split(" | ");
        const baseDetails = notesArr[0] || "";
        
        // System initial message
        if (baseDetails) {
            const sysPrefix = this.isBarangayAssistanceIncident(inc) ? 'Barangay Assistance Request' : 'SOS Received';
            newFeedHtml += `<div class="chat-bubble chat-incoming" style="align-self: flex-start; max-width: 85%; margin-top: 6px;"><strong>System:</strong> ${sysPrefix}. Details: ${baseDetails}</div>`;
        }
        
        let chatMessages = [];
        this.seenMessageIds = new Set();
        
        // Fetch new messages from API
        if (inc.id && !inc.id.startsWith("DRAFT-")) {
            try {
                const token = this.getAuthToken();
                const headers = {};
                if (token) headers['Authorization'] = `Bearer ${token}`;
                const response = await fetch(`/api/incidents/${inc.id}/messages`, { headers });
                if (response.ok) {
                    const data = await response.json();
                    if (data.success && data.messages && data.messages.length > 0) {
                        chatMessages = data.messages;
                        data.messages.forEach(msg => {
                            const idKey = msg.id ? String(msg.id) : null;
                            const clientKey = msg.client_message_id ? String(msg.client_message_id) : null;
                            if (idKey && this.seenMessageIds.has(idKey)) return;
                            if (clientKey && this.seenMessageIds.has(clientKey)) return;
                            if (idKey) this.seenMessageIds.add(idKey);
                            if (clientKey) this.seenMessageIds.add(clientKey);

                            newFeedHtml += this.buildMessageHtml(msg);
                        });
                    }
                }
            } catch (err) {
                console.error("Failed to fetch admin messages", err);
            }
        }
        
        // Render Legacy Details AND offline appended notes without duplicating DB messages
        if (notesArr.length > 1) {
            for (let i = 1; i < notesArr.length; i++) {
                const note = notesArr[i];
                let text = "";
                let isDispatcher = false;

                if (note.startsWith("Dispatcher:")) {
                    text = note.replace("Dispatcher:", "").trim();
                    isDispatcher = true;
                } else if (note.startsWith("Notes:")) {
                    text = note.replace("Notes:", "").trim();
                } else {
                    continue; // e.g. "Files Attached: X media logs"
                }

                // Check if this text is already in DB messages to prevent duplication
                const isDuplicate = chatMessages.some(msg => msg.message_type === 'text' && msg.message_content === text);
                if (isDuplicate) {
                    continue; // Skip rendering this as it is already drawn from DB
                }

                if (isDispatcher) {
                    newFeedHtml += `
                        <div class="chat-message-row" style="display: flex; flex-direction: column; align-items: flex-end; align-self: flex-end; margin-top: 10px; max-width: 85%;">
                            <span style="font-size: 11px; color: var(--text-secondary); font-weight: 600; margin-bottom: 2px; margin-right: 2px;">Command Center</span>
                            <div class="chat-bubble chat-outgoing">${text}</div>
                        </div>
                    `;
                } else {
                    newFeedHtml += `
                        <div class="chat-message-row" style="display: flex; gap: 8px; align-items: flex-start; align-self: flex-start; margin-top: 10px; max-width: 85%;">
                            <div>${defaultAvatarHtml}</div>
                            <div style="display: flex; flex-direction: column; align-items: flex-start;">
                                <span style="font-size: 12px; color: var(--text-secondary); font-weight: 600; margin-bottom: 2px; margin-left: 2px;">${firstName}</span>
                                <div class="chat-bubble chat-incoming">${text}</div>
                            </div>
                        </div>
                    `;
                }
            }
        }

        if (isClosed) {
            newFeedHtml += `
                <div style="text-align: center; font-size: 11px; color: var(--text-secondary); padding: 10px 0; margin-top: 8px; font-style: italic; border-top: 1px dashed var(--border-color, #e5e7eb);">
                    <i class="fa-solid fa-lock"></i> Incident is ${inc.status} &bull; Chat is closed
                </div>
            `;
        }
        
        chatFeed.innerHTML = newFeedHtml;
        chatFeed.scrollTo({ top: chatFeed.scrollHeight, behavior: 'smooth' });
    }

    async sendDispatcherChat() {
        if (!this.selectedIncident || this.isSendingChat) return;
        const input = document.getElementById("admin-chat-input");
        const sendBtn = document.getElementById("btn-admin-send");
        if (!input) return;
        const msg = input.value.trim();
        if (!msg) return;

        this.isSendingChat = true;
        if (sendBtn) sendBtn.disabled = true;
        input.value = "";
        
        const clientMessageId = 'admin-' + Date.now() + '-' + Math.random().toString(36).substring(2, 9);
        const fd = new FormData();
        const senderId = this.user ? (this.user.username || this.user.id || 'ADMIN') : 'ADMIN';
        const senderRole = this.user && this.user.type === 'barangay_admin' ? `Barangay ${this.user.barangay || 'Official'}` : 'Command Center';
        fd.append('senderId', senderId);
        fd.append('senderRole', senderRole);
        fd.append('messageType', 'text');
        fd.append('messageContent', msg);
        fd.append('clientMessageId', clientMessageId);
        
        try {
            const token = this.getAuthToken();
            const headers = {};
            if (token) headers['Authorization'] = `Bearer ${token}`;
            const res = await fetch(`/api/incidents/${this.selectedIncident.id}/messages`, {
                method: 'POST',
                headers,
                body: fd
            });
            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.error || `Server returned ${res.status}`);
            }
        } catch (err) {
            console.error("Failed to send text message", err);
            input.value = msg;
            alert("Failed to send message: " + (err.message || "Network error. Please try again."));
        } finally {
            this.isSendingChat = false;
            if (sendBtn) sendBtn.disabled = false;
            input.focus();
        }
    }

    initiateCall(type) {
        if (!this.selectedIncident) return;
        alert(`Initiating ${type} call to user for incident ${this.selectedIncident.id}...`);
        this.socket.emit('admin-call-initiate', {
            incidentId: this.selectedIncident.id,
            type: type
        });
    }

    updateUnitDropdown() {
        if (!this.selectedIncident) return;

        const isBrgyAdmin = Boolean(this.user && this.user.type === 'barangay_admin');
        const normalizeBrgy = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        const unitGroup = document.getElementById("dispatch-unit-group") || (this.unitSelector ? this.unitSelector.closest('.form-group') : null);
        const vehicleGroup = document.getElementById("dispatch-vehicle-group") || (this.vehicleSelector ? this.vehicleSelector.closest('.form-group') : null);

        if (isBrgyAdmin) {
            const statusOptions = [
                { value: 'pending', label: 'Pending' },
                { value: 'acknowledged', label: 'Acknowledged' },
                { value: 'dispatching', label: 'Responding / Dispatching' },
                { value: 'resolved', label: 'Resolved' },
                { value: 'closed', label: 'Closed' },
                { value: 'cancelled', label: 'Cancelled' }
            ];
            this.statusSelector.innerHTML = statusOptions.map(o => `<option value="${o.value}">${o.label}</option>`).join('');
            const curStatus = (this.selectedIncident.status || 'pending').toLowerCase();
            this.statusSelector.value = statusOptions.some(o => o.value === curStatus) ? curStatus : 'pending';
        } else {
            this.statusSelector.value = this.selectedIncident.status || 'Draft';
        }
        this.statusSelector.disabled = false;

        this.unitSelector.innerHTML = '<option value="">-- Select Available Personnel/Unit --</option>';
        this.vehicleSelector.innerHTML = '<option value="">-- Select Available Vehicle --</option>';

        // BARANGAY ACCOUNT ONLY: Hide municipal Personnel/Unit responders and restrict selection strictly
        // to THIS barangay's own Available rescue vehicles from their Rescue Vehicles tab.
        if (isBrgyAdmin) {
            if (unitGroup) {
                unitGroup.classList.add("hidden");
                unitGroup.style.setProperty("display", "none", "important");
            }
            if (vehicleGroup) {
                vehicleGroup.classList.remove("hidden");
                vehicleGroup.style.display = '';
            }
            this.unitSelector.value = '';
            this.unitSelector.disabled = true;

            const myBrgyKey = normalizeBrgy(this.user.barangay);
            const brgyAvailableVehicles = (this.rescue_vehicles || []).filter(v => {
                if (!v || (v.is_active !== undefined && Number(v.is_active) === 0)) return false;
                const isAvail = String(v.status || '').trim().toLowerCase() === 'available';
                if (!isAvail) return false;
                return normalizeBrgy(v.barangay || v.agency) === myBrgyKey;
            });

            if (brgyAvailableVehicles.length === 0) {
                this.vehicleSelector.innerHTML = `<option value="">-- No Available Rescue Vehicle in Brgy. ${this.user.barangay || ''} --</option>`;
            } else {
                this.vehicleSelector.innerHTML = '<option value="">-- Select Available Rescue Vehicle --</option>';
                brgyAvailableVehicles.forEach(v => {
                    const opt = document.createElement("option");
                    opt.value = v.id;
                    const plate = v.plate_number || v.number || 'NO-PLATE';
                    const typeLabel = v.type ? ` • ${v.type}` : '';
                    opt.textContent = `${v.name} (${plate})${typeLabel}`;
                    this.vehicleSelector.appendChild(opt);
                });
            }

            let hasAssignedOwnVehicle = false;
            if (this.selectedIncident.assignedVehicle) {
                const matchedV = (this.rescue_vehicles || []).find(v =>
                    v &&
                    normalizeBrgy(v.barangay || v.agency) === myBrgyKey &&
                    (String(v.id) === String(this.selectedIncident.assignedVehicle) ||
                     String(this.selectedIncident.assignedVehicle).includes(v.name))
                );
                if (matchedV) {
                    hasAssignedOwnVehicle = true;
                    if (!Array.from(this.vehicleSelector.options).some(o => String(o.value) === String(matchedV.id))) {
                        const opt = document.createElement("option");
                        opt.value = matchedV.id;
                        opt.textContent = `${matchedV.name} (${matchedV.plate_number || matchedV.number || 'NO-PLATE'}) [Currently Assigned]`;
                        this.vehicleSelector.appendChild(opt);
                    }
                    this.vehicleSelector.value = matchedV.id;
                }
            }

            this.vehicleSelector.disabled = brgyAvailableVehicles.length === 0 && !hasAssignedOwnVehicle;
            this.dispatchBtn.disabled = false;
            return;
        }

        // MDRRMO / BFP / PNP / Authority accounts use Responders (Personnel/Unit) only — hide Rescue Vehicles selector
        if (unitGroup) {
            unitGroup.classList.remove("hidden");
            unitGroup.style.display = '';
        }
        if (vehicleGroup) {
            vehicleGroup.classList.add("hidden");
            vehicleGroup.style.setProperty("display", "none", "important");
        }
        this.vehicleSelector.value = '';
        this.vehicleSelector.disabled = true;

        const availableUnits = this.responders.filter(r => r.status === 'available');
        
        // Simple Haversine helper
        const getDistance = (lat1, lon1, lat2, lon2) => {
            const p = 0.017453292519943295;
            const c = Math.cos;
            const a = 0.5 - c((lat2 - lat1) * p)/2 + 
                    c(lat1 * p) * c(lat2 * p) * 
                    (1 - c((lon2 - lon1) * p))/2;
            return 12742 * Math.asin(Math.sqrt(a)); 
        };
        
        // Sort by distance to incident
        availableUnits.sort((a, b) => {
            return getDistance(a.lat, a.lng, this.selectedIncident.lat, this.selectedIncident.lng) - getDistance(b.lat, b.lng, this.selectedIncident.lat, this.selectedIncident.lng);
        });
        
        const recommendedGroup = document.createElement("optgroup");
        recommendedGroup.label = "Recommended Responders";
        const otherGroup = document.createElement("optgroup");
        otherGroup.label = "Other Available Responders";
        
        let closestRecommendedLabeled = false;
        
        availableUnits.forEach((r) => {
            const cat = (this.selectedIncident.category || "").toLowerCase();
            let isRecommended = false;
            
            if (cat === "fire" && r.type === "fire") isRecommended = true;
            else if (cat === "medical" && r.type === "medical") isRecommended = true;
            else if (cat === "crime" && r.type === "police") isRecommended = true;
            else if (cat === "accident" && (r.type === "medical" || r.type === "police")) isRecommended = true;
            else if (cat === "flood" || cat === "rescue" || cat === "hardware emergency" || cat === "other" || cat === "barangay") isRecommended = true;
            
            const opt = document.createElement("option");
            opt.value = r.id;
            
            let label = `${r.name} [${r.type.toUpperCase()}]`;
            if (isRecommended && !closestRecommendedLabeled) {
                label += " (Closest)";
                closestRecommendedLabeled = true;
            }
            opt.textContent = label;
            
            if (isRecommended) {
                recommendedGroup.appendChild(opt);
            } else {
                otherGroup.appendChild(opt);
            }
        });
        
        if (recommendedGroup.children.length > 0) this.unitSelector.appendChild(recommendedGroup);
        if (otherGroup.children.length > 0) this.unitSelector.appendChild(otherGroup);
        
        if (this.selectedIncident.assignedUnit) this.unitSelector.value = this.selectedIncident.assignedUnit;

        this.unitSelector.disabled = false;
        this.vehicleSelector.disabled = true;
        this.dispatchBtn.disabled = false;
    }

    async handleDispatch() {
        if (!this.selectedIncident) return;

        const isBrgyAdmin = Boolean(this.user && this.user.type === 'barangay_admin');
        if (isBrgyAdmin && ['resolved', 'closed', 'cancelled', 'canceled'].includes(String(this.selectedIncident.status || '').trim().toLowerCase())) {
            alert("This report is already resolved or cancelled and can no longer be managed.");
            return;
        }
        const normalizeBrgy = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        const unitId = isBrgyAdmin ? "" : this.unitSelector.value;
        const vehicleId = isBrgyAdmin ? this.vehicleSelector.value : "";
        let status = this.statusSelector.value;
        const statusLower = String(status || '').trim().toLowerCase();
        const isTerminalTarget = ['resolved', 'closed', 'cancelled', 'canceled'].includes(statusLower);

        let selectedVehicleObj = null;
        let isNewVehicleAssignment = false;
        if (vehicleId && !isTerminalTarget) {
            selectedVehicleObj = (this.rescue_vehicles || []).find(v => String(v.id) === String(vehicleId));
            const alreadyAssigned = this.selectedIncident.assignedVehicle &&
                (String(this.selectedIncident.assignedVehicle) === String(vehicleId) ||
                 (selectedVehicleObj && String(this.selectedIncident.assignedVehicle).includes(selectedVehicleObj.name)));

            if (isBrgyAdmin) {
                const myBrgyKey = normalizeBrgy(this.user.barangay);
                if (!selectedVehicleObj || normalizeBrgy(selectedVehicleObj.barangay || selectedVehicleObj.agency) !== myBrgyKey) {
                    alert(`You can only assign an available rescue vehicle registered to Barangay ${this.user.barangay}.`);
                    return;
                }
                if (!alreadyAssigned && String(selectedVehicleObj.status || '').trim().toLowerCase() !== 'available') {
                    alert(`Vehicle "${selectedVehicleObj.name}" is not currently Available.`);
                    return;
                }
            }

            if (selectedVehicleObj && !alreadyAssigned) {
                const confirmed = confirm(`Confirm Rescue Vehicle Assignment:\n\nAssign "${selectedVehicleObj.name}" (${selectedVehicleObj.plate_number || selectedVehicleObj.number} — Brgy. ${selectedVehicleObj.barangay}) to Incident ${this.selectedIncident.id}?\n\nIncident status will be set to Responding / Dispatching and the vehicle status will be updated to On Duty.`);
                if (!confirmed) return;
                isNewVehicleAssignment = true;
                // Automatically advance Pending/Acknowledged to Responding / Dispatching when dispatching a rescue vehicle
                if (isBrgyAdmin && ['pending', 'acknowledged', 'new', ''].includes(statusLower)) {
                    status = 'dispatching';
                    this.statusSelector.value = 'dispatching';
                }
            }
        }

        this.unitSelector.disabled = true;
        this.vehicleSelector.disabled = true;
        this.statusSelector.disabled = true;
        this.dispatchBtn.disabled = true;
        
        try {
            const token = this.getAuthToken();
            if (!isTerminalTarget && isNewVehicleAssignment && selectedVehicleObj && String(selectedVehicleObj.status).toLowerCase() === 'available') {
                const assignRes = await fetch(`/api/rescue-vehicles/${selectedVehicleObj.id}/assign`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
                    },
                    body: JSON.stringify({
                        incident_id: this.selectedIncident.id,
                        confirmed: true,
                        remarks: `Assigned via Incident Console to ${this.selectedIncident.id}`
                    })
                });
                const assignData = await assignRes.json().catch(() => ({}));
                if (!assignRes.ok || !assignData.success) {
                    alert(assignData.error || "Failed to assign rescue vehicle.");
                    await this.loadRescueVehicles();
                    return;
                }
            }

            const vehicleLabel = (!isTerminalTarget && selectedVehicleObj)
                ? `${selectedVehicleObj.name} (${selectedVehicleObj.plate_number || selectedVehicleObj.number}) - Brgy. ${selectedVehicleObj.barangay}`
                : (isTerminalTarget ? (this.selectedIncident.assignedVehicle || null) : (vehicleId || null));

            const payload = {
                status: status,
                assignedUnit: unitId,
                assignedVehicle: vehicleLabel,
                assignedVehicleId: (!isTerminalTarget && selectedVehicleObj) ? selectedVehicleObj.id : null,
                updatedBy: this.user ? (this.user.name || (this.user.type === 'barangay_admin' ? `Barangay ${this.user.barangay} Official` : 'Command Center')) : 'Command Center'
            };
            
            if (status === 'dispatching' && (unitId || (isBrgyAdmin && vehicleLabel))) {
                payload.responseProgress = 'en_route';
            } else if (isTerminalTarget) {
                payload.responseProgress = null; // Clear on resolve/close/cancel
                if (this.gpsStreams && this.gpsStreams[this.selectedIncident.id]) {
                    clearInterval(this.gpsStreams[this.selectedIncident.id]);
                    delete this.gpsStreams[this.selectedIncident.id];
                }
            }
            
            const res = await fetch(`/api/incidents/${this.selectedIncident.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (this.user && this.user.type === 'barangay_admin' && res.ok) {
                this.selectedIncident.status = status;
                if (unitId) this.selectedIncident.assignedUnit = unitId;
                this.selectedIncident.assignedVehicle = vehicleLabel;
                await this.loadRescueVehicles();

                const statusLabelMap = {
                    pending: 'Pending',
                    acknowledged: 'Acknowledged',
                    dispatching: 'Responding / Dispatching',
                    resolved: 'Resolved',
                    closed: 'Closed',
                    cancelled: 'Cancelled'
                };
                const statusLabel = statusLabelMap[(status || '').toLowerCase()] || status;
                const vehicleNote = (!isTerminalTarget && selectedVehicleObj)
                    ? ` Rescue Vehicle "${selectedVehicleObj.name}" (${selectedVehicleObj.plate_number || selectedVehicleObj.number}) assigned.`
                    : (isTerminalTarget ? ` Assigned rescue vehicle returned to Available.` : '');
                await this.postAutomatedOfficialMessage(`[Status Update] Emergency report status updated to "${statusLabel}" by Barangay ${this.user.barangay} Officials.${vehicleNote}`);

                if (['resolved', 'closed', 'cancelled', 'canceled'].includes((status || '').toLowerCase())) {
                    this.deselectIncident();
                } else {
                    this.selectIncidentForDispatch(this.selectedIncident.id);
                }
                this.renderLogsTable();
                this.renderHistoryRecords();
                this.updateAnalytics();
            } else if (res.ok && ['resolved', 'closed', 'cancelled', 'canceled'].includes((status || '').toLowerCase())) {
                this.deselectIncident();
            }

            alert('Incident updated successfully.');
            
            if (unitId && status === 'dispatching') {
                const unit = this.responders.find(r => r.id === unitId);
                if (unit) this.streamVehicleGPS(unit, this.selectedIncident);
            }
        } catch(e) {
            console.error(e);
            alert('Failed to update incident.');
        } finally {
            if (this.selectedIncident) {
                if (isBrgyAdmin) {
                    this.updateUnitDropdown();
                } else {
                    this.unitSelector.disabled = false;
                    this.vehicleSelector.disabled = false;
                    this.statusSelector.disabled = false;
                    this.dispatchBtn.disabled = false;
                }
            }
        }
    }

    async acknowledgeIncident(id) {
        const inc = this.incidents.find(i => i.id === id) || this.selectedIncident;
        if (!inc) return;
        this.selectedIncident = inc;

        try {
            const officialName = this.user ? (this.user.name || `Barangay ${this.user.barangay} Official`) : 'Barangay Official';
            const res = await fetch(`/api/incidents/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    status: 'acknowledged',
                    updatedBy: officialName
                })
            });
            if (res.ok) {
                inc.status = 'acknowledged';
                await this.postAutomatedOfficialMessage(`[Official Acknowledgment] Emergency report has been acknowledged by Barangay ${this.user ? this.user.barangay : ''} Officials. Assistance is being coordinated.`);
                this.selectIncidentForDispatch(id);
                this.renderLogsTable();
                this.renderHistoryRecords();
                this.updateAnalytics();
            }
        } catch (err) {
            console.error("Failed to acknowledge incident:", err);
            alert("Failed to acknowledge report.");
        }
    }

    async postAutomatedOfficialMessage(messageText) {
        if (!this.selectedIncident || !messageText) return;
        const senderId = this.user ? (this.user.username || this.user.id || 'ADMIN') : 'ADMIN';
        const senderRole = this.user && this.user.type === 'barangay_admin'
            ? `Barangay ${this.user.barangay || 'Official'}`
            : 'Command Center';
        const clientMessageId = 'admin-status-' + Date.now() + '-' + Math.random().toString(36).substring(2, 9);
        try {
            const token = this.getAuthToken();
            const headers = { 'Content-Type': 'application/json' };
            if (token) headers['Authorization'] = `Bearer ${token}`;
            await fetch(`/api/incidents/${this.selectedIncident.id}/messages`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    senderId,
                    senderRole,
                    messageType: 'text',
                    messageContent: messageText,
                    clientMessageId
                })
            });
        } catch (e) {
            console.error("Failed to post automated official message:", e);
        }
    }

    streamVehicleGPS(unit, incident) {
        const startLat = unit.lat;
        const startLng = unit.lng;
        const endLat = incident.lat;
        const endLng = incident.lng;
        
        const totalSteps = 50;
        let step = 0;
        
        const dispatchTime = Date.now();
        this.gpsStreams = this.gpsStreams || {};
        this.gpsStreams[incident.id] = setInterval(() => {
            step++;
            const r = step / totalSteps;
            
            const currentLat = startLat + (endLat - startLat) * r;
            const currentLng = startLng + (endLng - startLng) * r;
            
            // Emit coordinates update to server (will reflect to citizen map as well!)
            this.socket.emit('responder-gps-update', {
                id: unit.id,
                lat: currentLat,
                lng: currentLng
            });

            if (step >= totalSteps) {
                clearInterval(this.gpsStreams[incident.id]);
                delete this.gpsStreams[incident.id];
                
                // Simulate on-site arrival
                setTimeout(() => {
                    fetch(`/api/incidents/${incident.id}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ status: 'dispatching', responseProgress: 'on_scene' })
                    });
                    
                    // Simulate start of rescue operations shortly after arrival
                    setTimeout(() => {
                        fetch(`/api/incidents/${incident.id}`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ status: 'dispatching', responseProgress: 'rescue_in_progress' })
                        });
                        
                        // Track response duration metrics (from dispatch to start of rescue)
                        const elapsed = Math.round((Date.now() - dispatchTime) / 1000);
                        CommandDashboard.responseTimes = CommandDashboard.responseTimes || [];
                        CommandDashboard.responseTimes.push(elapsed);
                        
                        this.playSuccessChime();
                    }, 4000); // Wait 4s on scene before rescue in progress
                }, 800);
            }
        }, 60);
    }

    renderLogsTable() {
        const tbody = document.getElementById("logs-tbody");
        if (!tbody) return;

        if (this.incidents.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--text-muted);">No emergencies logged.</td></tr>`;
            return;
        }

        const filterSelect = document.getElementById("logs-filter-status");
        const statusFilter = filterSelect ? filterSelect.value.toLowerCase() : "all";

        const filteredIncidents = this.incidents.filter(inc => {
            if (statusFilter === "all") return true;
            return (inc.status || "").toLowerCase() === statusFilter;
        });

        if (filteredIncidents.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--text-muted);">No emergencies match the selected status.</td></tr>`;
            return;
        }

        let html = '';
        filteredIncidents.forEach(inc => {
            const time = new Date(inc.createdAt).toLocaleTimeString();
            const latencyMs = inc.networkReceivedAt ? (inc.networkReceivedAt - inc.createdAt) : 0;
            
            let latencyHTML = '';
            if (latencyMs < 500) {
                latencyHTML = `<span class="latency-label-low"><i class="fa-solid fa-check"></i> ${latencyMs}ms</span>`;
            } else {
                latencyHTML = `<span class="latency-label-high"><i class="fa-solid fa-cloud-arrow-up"></i> ${Math.round(latencyMs/1000)}s (Synced)</span>`;
            }

            const stLower = (inc.status || 'pending').toLowerCase();
            const badgeColor = (stLower === 'resolved' || stLower === 'closed') ? 'var(--success)' : 
                               stLower === 'acknowledged' ? '#059669' :
                               stLower === 'cancelled' ? 'var(--text-muted)' : 
                               stLower === 'draft' ? 'var(--warning)' : 'var(--info)';

            const isBrgyAdmin = this.user && this.user.type === 'barangay_admin';
            const isAssistReq = this.isBarangayAssistanceIncident(inc);
            const isBrgyTerminal = ['resolved', 'closed', 'cancelled', 'canceled'].includes(stLower);
            const canAck = isBrgyAdmin && !isAssistReq && !isBrgyTerminal && (stLower === 'pending' || stLower === 'new');

            html += `
                <tr class="${inc.status === 'new' ? 'new-incident-row' : ''}">
                    <td style="font-size: 13px;">${inc.id}</td>
                    <td style="font-size: 13px;">${isBrgyAdmin ? new Date(inc.createdAt || inc.created_at || inc.timestamp || Date.now()).toLocaleString() : time}</td>
                    <td>
                        <div style="display: flex; align-items: center; gap: 8px;">
                            ${inc.category === 'Hardware Emergency' ? `<div style="width: 24px; height: 24px; border-radius: 50%; background: var(--danger); display: flex; align-items: center; justify-content: center; color: white; font-size: 12px;"><i class="fa-solid fa-microchip"></i></div>` : this.getAvatarHtml(inc.profile_image, inc.gender, 24)}
                            <div>
                                <b style="color: var(--text-primary); font-size: 13px;">${inc.reporter || inc.name || 'Unknown'}</b><br>
                                <span style="font-size:11px; color:var(--text-muted);">${inc.category === 'Hardware Emergency' ? 'SYSTEM TRIGGER' : (inc.reporterPhone || inc.phone || 'Unknown')}</span>
                            </div>
                        </div>
                    </td>
                    <td class="capitalize" style="font-size: 13px;">${this.formatCategoryLabel(inc)}</td>
                    <td class="font-mono" style="font-size: 13px; color: var(--text-secondary);">${Number(inc.lat || 0).toFixed(4)}, ${Number(inc.lng || 0).toFixed(4)}</td>
                    <td style="font-size: 13px;">${latencyHTML}</td>
                    <td>${inc.category === 'Hardware Emergency' ? `<span style="color: var(--danger); font-size: 12px; font-weight: bold; text-transform: uppercase;"><i class="fa-solid fa-triangle-exclamation"></i> Alert!</span>` : `<span class="badge" style="background: ${badgeColor}; color: white; padding: 4px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; text-transform: uppercase;">${inc.status}</span>`}</td>
                    <td style="font-size: 13px;">
                        ${inc.status === 'draft' ? 
                            `<i class="fa-regular fa-clock text-warning"></i> Drafting` : 
                            (inc.category === 'Hardware Emergency' ? `<span style="color: var(--text-muted); font-size: 11px;"><i class="fa-solid fa-microchip"></i> Hardware Log</span>` : 
                            (isBrgyAdmin ? (
                                isBrgyTerminal ? (
                                    (stLower === 'resolved' || stLower === 'closed')
                                        ? `<span style="color: var(--success); font-weight: 500;"><i class="fa-solid fa-check"></i> ${stLower === 'closed' ? 'Closed' : 'Resolved'}</span>`
                                        : `<span style="color: var(--danger); font-weight: 500;"><i class="fa-solid fa-ban"></i> Cancelled</span>`
                                ) : `
                                <div style="display:flex; gap:4px; align-items:center;">
                                    <button class="btn btn-secondary" style="padding: 4px 10px; font-size: 11px; background-color: white; border: 1px solid var(--border-color); border-radius: 4px; cursor: pointer;" onclick="window.dashSelectIncident('${inc.id}')">${isAssistReq ? '<i class="fa-solid fa-comments"></i> Chat MDRRMO' : 'Manage'}</button>
                                    ${canAck ? `<button class="btn btn-primary" style="padding: 4px 8px; font-size: 11px; background-color: #059669; color: white; border: none; border-radius: 4px; cursor: pointer;" onclick="event.stopPropagation(); window.dashAcknowledgeIncident('${inc.id}')">Ack</button>` : ''}
                                </div>
                            `) : (inc.status !== 'resolved' && inc.status !== 'cancelled' ? 
                                `<button class="btn btn-secondary" style="padding: 4px 12px; font-size: 11px; background-color: white; border: 1px solid var(--border-color); border-radius: 4px; cursor: pointer;" onclick="window.dashSelectIncident('${inc.id}')">Manage</button>` : 
                                (inc.status === 'resolved' ? `<span style="color: var(--success); font-weight: 500;"><i class="fa-solid fa-check"></i> Resolved</span>` : `<span style="color: var(--danger); font-weight: 500;"><i class="fa-solid fa-ban"></i> Cancelled</span>`)
                            )))
                        }
                    </td>
                </tr>
            `;
        });
        tbody.innerHTML = html;
    }

    renderHistoryRecords() {
        if (!this.historyTableBody) return;

        const searchQuery = this.histSearch ? this.histSearch.value.toLowerCase() : "";
        const statusFilter = this.histStatusFilter ? this.histStatusFilter.value : "all";
        const typeFilter = this.histTypeFilter ? this.histTypeFilter.value : "all";
        const dateFilter = this.histDateFilter ? this.histDateFilter.value : "";

        // Status Map
        const getMappedStatus = (rawStatus) => {
            const lower = (rawStatus || '').toLowerCase();
            if (['resolved', 'closed'].includes(lower)) return 'Resolved';
            if (['cancelled', 'canceled'].includes(lower)) return 'Cancelled';
            return 'Pending';
        };

        const sourceIncidents = (this.allIncidents && this.allIncidents.length > 0) ? this.allIncidents : this.incidents;

        const filtered = sourceIncidents.filter(inc => {
            // Search
            if (searchQuery) {
                const searchStr = `${inc.id} ${inc.reporter || inc.name || ''} ${inc.barangay || ''} ${inc.address || ''} ${inc.details || inc.description || ''}`.toLowerCase();
                if (!searchStr.includes(searchQuery)) return false;
            }
            // Status
            const mappedStatus = getMappedStatus(inc.status);
            if (statusFilter !== 'all' && mappedStatus.toLowerCase() !== statusFilter) return false;
            // Type
            if (typeFilter !== 'all' && this.normalizeCategory(inc) !== typeFilter) return false;
            // Date
            if (dateFilter) {
                const ts = inc.createdAt || inc.created_at || inc.timestamp;
                const dObj = new Date(ts);
                if (isNaN(dObj.getTime())) return false;
                const incDate = dObj.toISOString().split('T')[0];
                if (incDate !== dateFilter) return false;
            }
            return true;
        });

        // Update Summary Cards
        let counts = { pending: 0, resolved: 0, cancelled: 0 };
        sourceIncidents.forEach(inc => {
            const mapped = getMappedStatus(inc.status).toLowerCase();
            if (counts[mapped] !== undefined) counts[mapped]++;
        });

        if (this.histTotal) this.histTotal.textContent = sourceIncidents.length;
        if (this.histPending) this.histPending.textContent = counts.pending;
        if (this.histResolved) this.histResolved.textContent = counts.resolved;
        if (this.histCancelled) this.histCancelled.textContent = counts.cancelled;

        // Render Table
        let html = '';
        if (filtered.length === 0) {
            html = `<tr><td colspan="7" class="text-center" style="padding: 24px;">No emergency records found.</td></tr>`;
        } else {
            filtered.forEach(inc => {
                const mappedStatus = getMappedStatus(inc.status);
                let badgeClass = 'bg-warning';
                if (mappedStatus === 'Resolved') badgeClass = 'bg-success';
                if (mappedStatus === 'Cancelled') badgeClass = 'bg-danger';

                const timestamp = inc.createdAt || inc.created_at || inc.timestamp;
                const d = new Date(timestamp);
                const timeStr = isNaN(d) ? 'Unknown Date' : `${d.toLocaleDateString()} ${d.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}`;
                const reporterName = inc.reporter || inc.name || 'Unknown';
                const cat = this.formatCategoryLabel(inc);
                let loc = inc.address || (inc.barangay ? `Brgy. ${inc.barangay}` : '');
                if (!loc && inc.lat && inc.lng) loc = `GPS: ${Number(inc.lat).toFixed(4)}, ${Number(inc.lng).toFixed(4)}`;
                if (!loc) loc = 'Unknown Location';
                
                const hasLocation = !!(inc.lat && inc.lng);
                const viewBtn = hasLocation ? `<button class="btn btn-secondary" style="padding: 2px 6px; font-size: 10px; margin-left: 8px; border-radius: 4px;" onclick="window.dashViewMapLocation(${inc.lat}, ${inc.lng}, '${inc.id}')">View</button>` : '';

                html += `
                    <tr style="transition: all 0.2s ease;">
                        <td class="font-mono text-sm" style="font-weight: 500; color: var(--text-primary); padding: 16px 10px;">${inc.id}</td>
                        <td style="padding: 16px 10px; color: var(--text-secondary);"><span style="background: var(--bg-tertiary); padding: 4px 10px; border-radius: 20px; font-size: 12px; font-weight: 500;">${cat}</span></td>
                        <td style="padding: 16px 10px; color: var(--text-secondary); font-weight: 500;">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                ${this.getAvatarHtml(inc.profile_image, inc.gender, 24)}
                                <span>${reporterName}</span>
                            </div>
                        </td>
                        <td style="padding: 16px 10px;"><div style="display: flex; align-items: center; max-width: 250px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-secondary);" title="${loc}"><i class="fa-solid fa-location-dot" style="color: var(--danger); margin-right: 4px; opacity: 0.8;"></i> ${loc} ${viewBtn}</div></td>
                        <td class="text-sm" style="padding: 16px 10px; color: var(--text-muted); font-size: 13px;">${timeStr}</td>
                        <td style="padding: 16px 10px;"><span class="badge ${badgeClass}" style="padding: 6px 12px; font-weight: 600;">${mappedStatus}</span></td>
                        <td style="padding: 16px 10px;">
                            <button class="btn btn-secondary" style="padding: 6px 12px; font-size: 12px; border-radius: 6px; font-weight: 500; background: var(--bg-tertiary); color: var(--text-primary); border: 1px solid var(--border-color); box-shadow: 0 1px 2px rgba(0,0,0,0.05);" onclick="window.dashViewHistoryDetails('${inc.id}')">View Details</button>
                        </td>
                    </tr>
                `;
            });
        }
        this.historyTableBody.innerHTML = html;
    }

    viewMapLocation(lat, lng, id) {
        // 1. Switch to Map tab
        const mapTab = document.querySelector("[data-tab='map']");
        if (mapTab && !mapTab.classList.contains("active")) {
            mapTab.click();
        }
        
        // 2. Focus map on coords
        if (this.map) {
            this.map.setView([lat, lng], 18);
            
            // 3. Highlight or add temporary marker
            this.map.closePopup();
            
            let existingMarker = null;
            this.map.eachLayer(layer => {
                if (layer.options && layer.options.incidentId === id) {
                    existingMarker = layer;
                }
            });
            
            if (existingMarker) {
                existingMarker.openPopup();
            } else {
                // Pin for historical incident
                const tempMarker = L.marker([lat, lng], {
                    icon: L.divIcon({
                        className: 'custom-div-icon',
                        html: `<div style="background-color:var(--danger);width:16px;height:16px;border-radius:50%;border:2px solid white;box-shadow:0 0 8px rgba(0,0,0,0.4);"></div>`,
                        iconSize: [16, 16],
                        iconAnchor: [8, 8]
                    })
                }).addTo(this.map);
                
                tempMarker.bindPopup(`<b>Incident ID:</b> ${id}<br><b>Location:</b> Historical Location<br><br><span style="font-size:10px;color:gray;">This is a resolved/archived incident.</span>`).openPopup();
                
                tempMarker.on('popupclose', () => {
                    this.map.removeLayer(tempMarker);
                });
            }
        }
    }

    viewHistoryDetails(id) {
        const inc = (this.allIncidents && this.allIncidents.find(i => i.id === id)) || this.incidents.find(i => i.id === id);
        if (!inc) return;

        const getMappedStatus = (rawStatus) => {
            const lower = (rawStatus || '').toLowerCase();
            if (['resolved', 'closed'].includes(lower)) return 'Resolved';
            if (['cancelled', 'canceled'].includes(lower)) return 'Cancelled';
            return 'Pending';
        };

        const timestamp = inc.createdAt || inc.created_at || inc.timestamp;
        const d = new Date(timestamp);
        
        document.getElementById("hist-det-id").textContent = inc.id;
        document.getElementById("hist-det-time").textContent = isNaN(d) ? 'Unknown Date' : `${d.toLocaleDateString()} ${d.toLocaleTimeString()}`;
        document.getElementById("hist-det-type").textContent = this.formatCategoryLabel(inc);
        
        const severity = inc.severity || 'Normal';
        const sevColor = severity.toLowerCase() === 'critical' ? 'var(--danger)' : 'var(--warning)';
        document.getElementById("hist-det-severity").innerHTML = `<span class="badge" style="background: ${sevColor}; color: white; padding: 4px 8px; border-radius: 4px;">${severity}</span>`;
        
        document.getElementById("hist-det-status").textContent = getMappedStatus(inc.status);
        
        const reporterName = inc.reporter || inc.name || 'Unknown';
        const reporterPhone = inc.reporterPhone || inc.phone || 'No Phone';
        document.getElementById("hist-det-reporter").textContent = `${reporterName} (${reporterPhone})`;
        
        const coordsStr = (inc.lat && inc.lng) ? ` (${Number(inc.lat).toFixed(6)}, ${Number(inc.lng).toFixed(6)})` : '';
        const brgyPrefix = inc.barangay ? `Brgy. ${inc.barangay} — ` : '';
        document.getElementById("hist-det-location").textContent = `${brgyPrefix}${inc.address || 'Reported Location'}${coordsStr}`;
        
        let formattedDetails = (inc.description || inc.details || "No notes available").replace(/ \| /g, "<br><br>");
        if (inc.media && Array.isArray(inc.media) && inc.media.length > 0) {
            const mediaItemsHtml = inc.media.map(m => {
                if (typeof m === 'string' && (m.startsWith('data:video/') || m.endsWith('.mp4') || m.endsWith('.webm'))) {
                    return `<video src="${m}" controls style="width:100px; height:80px; object-fit:cover; border-radius:6px; border:1px solid var(--border-color);"></video>`;
                }
                return `<img src="${m}" class="feedback-media-img" style="width:100px; height:80px; object-fit:cover; border-radius:6px; cursor:pointer; border:1px solid var(--border-color);" alt="Attachment">`;
            }).join('');
            formattedDetails += `<div style="margin-top:12px; padding-top:10px; border-top:1px solid var(--border-color);"><strong>Attachments (${inc.media.length}):</strong><div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:6px;">${mediaItemsHtml}</div></div>`;
        }
        document.getElementById("hist-det-desc").innerHTML = formattedDetails;
        
        // Responder details
        let assignedResponder = "None Assigned";
        if (inc.assignedUnit) {
            const resp = this.responders.find(r => r.id === inc.assignedUnit);
            if (resp) assignedResponder = resp.name;
        }
        document.getElementById("hist-det-responder").textContent = assignedResponder;
        document.getElementById("hist-det-vehicle").textContent = inc.assignedVehicle || inc.rescueVehicle || "None Assigned";

        document.getElementById("modal-history-details").classList.remove("hidden");
    }

    renderRespondersGrid() {
        const container = document.getElementById("responders-grid-container");
        if (!container) return;

        const searchQuery = document.getElementById("resp-search").value.toLowerCase();
        const typeFilter = document.getElementById("resp-filter-type").value;
        const statusFilter = document.getElementById("resp-filter-status").value;

        const filtered = this.responders.filter(r => {
            if (searchQuery && !r.name.toLowerCase().includes(searchQuery)) return false;
            if (typeFilter !== 'all' && r.type !== typeFilter) return false;
            if (statusFilter !== 'all' && r.status !== statusFilter) return false;
            return true;
        });

        let html = '';
        filtered.forEach(r => {
            const iconClass = r.type === 'medical' ? 'med' : (r.type === 'fire' ? 'fire' : 'police');
            const statusLower = (r.status || '').toLowerCase();
            const availableClass = statusLower === 'available' ? 'rep-available' : 'rep-busy';
            const displayStatus = statusLower === 'busy' ? 'On Rescue' : (statusLower === 'available' ? 'AVAILABLE' : r.status);
            html += `
                <div class="responder-card">
                    <div class="responder-card-top">
                        <span class="rep-name">${r.name}</span>
                        <span class="rep-status-badge ${availableClass}">${displayStatus}</span>
                    </div>
                    <div class="responder-card-body" style="margin: 12px 0;">
                        <i class="fa-solid ${r.icon} rep-icon ${iconClass}"></i>
                        <div style="text-align:right;">
                            <span style="color:var(--text-secondary); font-size:11px;">Coordinates:</span>
                            <div class="font-mono" style="font-size:12px; color: var(--text-primary); font-weight: 500;">${r.lat.toFixed(4)}, ${r.lng.toFixed(4)}</div>
                        </div>
                    </div>
                    <div style="display: flex; gap: 8px; margin-top: auto;">
                        <button class="btn btn-secondary" style="flex: 1; font-size: 13px; font-weight: 500; background: white; border: 1px solid var(--border-color); color: var(--text-secondary); padding: 8px;" onclick="window.dashEditResponder('${r.id}')"><i class="fa-solid fa-pen"></i> Edit</button>
                        <button class="btn" style="flex: 1; font-size: 13px; font-weight: 500; padding: 8px; background: rgba(239, 68, 68, 0.05); color: var(--danger); border: 1px solid rgba(239, 68, 68, 0.2);" onclick="window.dashDeleteResponder('${r.id}')"><i class="fa-solid fa-trash"></i> Delete</button>
                    </div>
                </div>
            `;
        });
        container.innerHTML = html;
    }

    async handleSaveResponder() {
        const id = document.getElementById("resp-id").value || `resp-${Date.now()}`;
        const isEdit = !!document.getElementById("resp-id").value;
        const name = document.getElementById("resp-name").value;
        const type = document.getElementById("resp-type").value;
        const status = document.getElementById("resp-status").value;
        const lat = parseFloat(document.getElementById("resp-lat").value);
        const lng = parseFloat(document.getElementById("resp-lng").value);
        const icon = document.getElementById("resp-icon").value;

        const url = isEdit ? `/api/responders/${id}` : `/api/responders`;
        const method = isEdit ? `PUT` : `POST`;

        try {
            const res = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id, name, type, lat, lng, status, icon })
            });
            const data = await res.json();
            if (data.success) {
                if (window.dashCloseResponderModal) window.dashCloseResponderModal();
            } else {
                alert("Failed to save responder: " + data.error);
            }
        } catch (e) {
            alert("Network error.");
        }
    }

    editResponder(id) {
        const r = this.responders.find(res => res.id === id);
        if (!r) return;
        document.getElementById("resp-id").value = r.id;
        document.getElementById("resp-name").value = r.name;
        document.getElementById("resp-type").value = r.type;
        document.getElementById("resp-status").value = r.status;
        document.getElementById("resp-lat").value = r.lat;
        document.getElementById("resp-lng").value = r.lng;
        document.getElementById("resp-icon").value = r.icon;
        
        document.getElementById("resp-modal-title").textContent = "Edit Responder";
        document.getElementById("responder-modal").classList.remove("hidden");
        document.body.style.overflow = "hidden";
    }

    async deleteResponder(id) {
        if (this.isDeletingResponder) return;
        this.isDeletingResponder = true;
        if (!confirm("Are you sure you want to delete this responder?")) {
            this.isDeletingResponder = false;
            return;
        }
        try {
            const res = await fetch(`/api/responders/${id}`, { method: 'DELETE' });
            const data = await res.json();
            if (!data.success) {
                alert("Failed to delete responder: " + data.error);
            }
        } catch(e) {
            alert("Network error.");
        } finally {
            setTimeout(() => { this.isDeletingResponder = false; }, 500);
        }
    }

    /* ==========================================================================
       BARANGAY & MDRRMO RESCUE VEHICLE MANAGEMENT
       ========================================================================== */

    initRescueVehicleControls() {
        const headingEl = document.getElementById("rv-dashboard-heading");
        const subHeadingEl = document.getElementById("rv-dashboard-subheading");
        const brgyFilterEl = document.getElementById("rv-filter-barangay");

        if (this.user && this.user.type === 'barangay_admin') {
            if (headingEl) headingEl.textContent = `Barangay ${this.user.barangay} Rescue Vehicles`;
            if (subHeadingEl) subHeadingEl.textContent = `Manage rescue vehicles assigned exclusively to Barangay ${this.user.barangay}.`;
            if (brgyFilterEl) {
                brgyFilterEl.innerHTML = `<option value="${this.user.barangay}">Brgy. ${this.user.barangay}</option>`;
                brgyFilterEl.disabled = true;
            }
        } else {
            if (headingEl) headingEl.textContent = "Municipal & Barangay Rescue Vehicle Fleet (MDRRMO)";
            if (subHeadingEl) subHeadingEl.textContent = "View, filter, and coordinate rescue vehicles across all barangays in Pozorrubio.";
            if (brgyFilterEl && window.POZORRUBIO_BARANGAYS && Array.isArray(window.POZORRUBIO_BARANGAYS)) {
                const opts = [`<option value="all">All Barangays</option>`];
                window.POZORRUBIO_BARANGAYS.forEach(b => {
                    opts.push(`<option value="${b.name}">Brgy. ${b.name}</option>`);
                });
                brgyFilterEl.innerHTML = opts.join('');
            }
        }

        const searchEl = document.getElementById("rv-search-input");
        const typeEl = document.getElementById("rv-filter-type");
        const statusEl = document.getElementById("rv-filter-status");
        if (searchEl) searchEl.addEventListener("input", () => this.renderRescueVehiclesDashboard());
        if (brgyFilterEl) brgyFilterEl.addEventListener("change", () => this.renderRescueVehiclesDashboard());
        if (typeEl) typeEl.addEventListener("change", () => this.renderRescueVehiclesDashboard());
        if (statusEl) statusEl.addEventListener("change", () => this.renderRescueVehiclesDashboard());

        const btnRefresh = document.getElementById("btn-refresh-rescue-vehicles");
        if (btnRefresh) btnRefresh.addEventListener("click", () => this.loadRescueVehicles());

        const btnOpenAdd = document.getElementById("btn-open-add-vehicle-modal");
        if (btnOpenAdd) btnOpenAdd.addEventListener("click", () => this.openAddRescueVehicleModal());

        const btnCloseModal = document.getElementById("btn-close-rv-modal");
        const btnCancelModal = document.getElementById("btn-cancel-rv-modal");
        if (btnCloseModal) btnCloseModal.addEventListener("click", () => this.closeRescueVehicleModal());
        if (btnCancelModal) btnCancelModal.addEventListener("click", () => this.closeRescueVehicleModal());

        const photoInput = document.getElementById("rv-form-photo");
        const previewBox = document.getElementById("rv-form-photo-preview-box");
        const previewImg = document.getElementById("rv-form-photo-preview");
        const btnClearPhoto = document.getElementById("btn-rv-clear-photo");

        if (photoInput) {
            photoInput.addEventListener("change", async () => {
                const dataUrl = await this.readFileAsDataUrl("rv-form-photo");
                if (dataUrl) {
                    this.currentEditingVehiclePhoto = dataUrl;
                    if (previewImg) previewImg.src = dataUrl;
                    if (previewBox) previewBox.classList.remove("hidden");
                }
            });
        }
        if (btnClearPhoto) {
            btnClearPhoto.addEventListener("click", () => {
                this.currentEditingVehiclePhoto = null;
                if (photoInput) photoInput.value = "";
                if (previewImg) previewImg.src = "";
                if (previewBox) previewBox.classList.add("hidden");
            });
        }

        const rvForm = document.getElementById("rescue-vehicle-form");
        if (rvForm) {
            rvForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                await this.handleSaveRescueVehicle();
            });
        }

        const btnCloseAssign = document.getElementById("btn-close-assign-rv-modal");
        const btnCancelAssign = document.getElementById("btn-cancel-assign-rv-modal");
        if (btnCloseAssign) btnCloseAssign.addEventListener("click", () => this.closeAssignRescueVehicleModal());
        if (btnCancelAssign) btnCancelAssign.addEventListener("click", () => this.closeAssignRescueVehicleModal());

        const assignForm = document.getElementById("assign-rescue-vehicle-form");
        if (assignForm) {
            assignForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                await this.handleConfirmAssignRescueVehicle();
            });
        }
    }

    async loadRescueVehicles() {
        const token = this.getAuthToken();
        try {
            const res = await fetch("/api/rescue-vehicles", {
                headers: token ? { "Authorization": `Bearer ${token}` } : {}
            });
            const data = await res.json();
            if (data.success) {
                this.rescue_vehicles = data.vehicles || [];
                if (Array.isArray(data.history)) {
                    this.rescue_vehicle_assignments = data.history;
                }
                this.renderRescueVehiclesDashboard();
                if (this.selectedIncident) this.updateUnitDropdown();
            }
        } catch (e) {
            console.error("Failed to load rescue vehicles:", e);
        }
    }

    getVehicleTypeIcon(type) {
        const t = String(type || '').toLowerCase();
        if (t.includes('ambulance')) return 'fa-truck-medical';
        if (t.includes('fire')) return 'fa-fire-extinguisher';
        if (t.includes('patrol')) return 'fa-shield-halved';
        if (t.includes('boat')) return 'fa-sailboat';
        return 'fa-van-shuttle';
    }

    getVehicleStatusStyle(status) {
        const s = String(status || 'Available').toLowerCase();
        if (s === 'on duty' || s === 'onduty' || s === 'assigned') {
            return { label: 'On Duty', bg: '#fff7ed', color: '#ea580c', border: '#fed7aa' };
        }
        if (s === 'under maintenance' || s === 'maintenance') {
            return { label: 'Under Maintenance', bg: '#fefce8', color: '#ca8a04', border: '#fef08a' };
        }
        if (s === 'unavailable') {
            return { label: 'Unavailable', bg: '#fef2f2', color: '#dc2626', border: '#fecaca' };
        }
        return { label: 'Available', bg: '#f0fdf4', color: '#16a34a', border: '#bbf7d0' };
    }

    renderRescueVehiclesDashboard() {
        const gridEl = document.getElementById("rescue-vehicles-grid");
        const histTbody = document.getElementById("rv-history-tbody");
        if (!gridEl) return;

        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        const isBrgyAdmin = this.user && this.user.type === 'barangay_admin';
        const myBrgyKey = isBrgyAdmin ? normKey(this.user.barangay) : null;

        // Scope vehicles to the user's barangay if Barangay Admin
        const scopedVehicles = (this.rescue_vehicles || []).filter(v => {
            if (v.is_active === 0 || v.is_active === false) return false;
            if (isBrgyAdmin && myBrgyKey) {
                return normKey(v.barangay || v.agency) === myBrgyKey;
            }
            return true;
        });

        // Update dynamic Barangay dropdown options for MDRRMO if any new barangays appear
        const brgyFilterEl = document.getElementById("rv-filter-barangay");
        if (!isBrgyAdmin && brgyFilterEl) {
            const currentVal = brgyFilterEl.value || 'all';
            const existingValues = new Set(Array.from(brgyFilterEl.options).map(o => o.value.toLowerCase()));
            scopedVehicles.forEach(v => {
                const bName = v.barangay || v.agency;
                if (bName && !existingValues.has(bName.toLowerCase())) {
                    existingValues.add(bName.toLowerCase());
                    const opt = document.createElement("option");
                    opt.value = bName;
                    opt.textContent = `Brgy. ${bName}`;
                    brgyFilterEl.appendChild(opt);
                }
            });
            brgyFilterEl.value = currentVal;
        }

        // Apply Search & Filters
        const searchQ = (document.getElementById("rv-search-input")?.value || '').trim().toLowerCase();
        const brgyFilter = isBrgyAdmin ? myBrgyKey : (brgyFilterEl?.value || 'all').toLowerCase();
        const typeFilter = (document.getElementById("rv-filter-type")?.value || 'all').toLowerCase();
        const statusFilter = (document.getElementById("rv-filter-status")?.value || 'all').toLowerCase();

        // Update 4 Summary KPI Cards (scoped to selected barangay or user's barangay)
        const kpiPool = scopedVehicles.filter(v => {
            if (!isBrgyAdmin && brgyFilter !== 'all' && normKey(v.barangay || v.agency) !== normKey(brgyFilter)) return false;
            return true;
        });
        const totalEl = document.getElementById("rv-stat-total");
        const availEl = document.getElementById("rv-stat-available");
        const onDutyEl = document.getElementById("rv-stat-onduty");
        const maintEl = document.getElementById("rv-stat-maintenance");

        if (totalEl) totalEl.textContent = String(kpiPool.length);
        if (availEl) availEl.textContent = String(kpiPool.filter(v => String(v.status || 'Available').toLowerCase() === 'available').length);
        if (onDutyEl) onDutyEl.textContent = String(kpiPool.filter(v => ['on duty', 'onduty', 'assigned'].includes(String(v.status || '').toLowerCase())).length);
        if (maintEl) maintEl.textContent = String(kpiPool.filter(v => ['under maintenance', 'maintenance', 'unavailable'].includes(String(v.status || '').toLowerCase())).length);

        const filtered = scopedVehicles.filter(v => {
            const nameStr = String(v.name || '').toLowerCase();
            const plateStr = String(v.plate_number || v.number || '').toLowerCase();
            const brgyStr = normKey(v.barangay || v.agency);
            const typeStr = String(v.type || '').toLowerCase();
            const stStyle = this.getVehicleStatusStyle(v.status);

            if (searchQ && !nameStr.includes(searchQ) && !plateStr.includes(searchQ) && !brgyStr.includes(searchQ)) {
                return false;
            }
            if (!isBrgyAdmin && brgyFilter !== 'all' && brgyStr !== normKey(brgyFilter)) {
                return false;
            }
            if (typeFilter !== 'all' && typeStr !== typeFilter) {
                return false;
            }
            if (statusFilter !== 'all' && stStyle.label.toLowerCase() !== statusFilter) {
                return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            gridEl.innerHTML = `
                <div style="grid-column: 1 / -1; background: var(--bg-card); border: 1px dashed var(--border-color); border-radius: 14px; padding: 36px 20px; text-align: center; color: var(--text-muted);">
                    <i class="fa-solid fa-van-shuttle" style="font-size: 32px; margin-bottom: 10px; opacity: 0.5;"></i>
                    <div style="font-size: 15px; font-weight: 700; color: var(--text-primary);">No Rescue Vehicles Found</div>
                    <div style="font-size: 13px; margin-top: 4px;">Click "+ Add Rescue Vehicle" to register a vehicle or adjust your search/filter criteria.</div>
                </div>
            `;
        } else {
            gridEl.innerHTML = filtered.map(v => {
                const st = this.getVehicleStatusStyle(v.status);
                const icon = this.getVehicleTypeIcon(v.type);
                const plate = v.plate_number || v.number || 'NO-PLATE';
                const brgy = v.barangay || v.agency || 'Pozorrubio';
                const canManage = !isBrgyAdmin || normKey(brgy) === myBrgyKey;
                const photoHtml = v.photo_url
                    ? `<img src="${v.photo_url}" class="id-doc-preview-img" alt="${v.name}" style="width: 100%; height: 155px; object-fit: cover; cursor: pointer; display: block;" title="Click to enlarge photo" />`
                    : `<div style="width: 100%; height: 155px; background: linear-gradient(135deg, #0f172a, #1e293b); display: flex; flex-direction: column; align-items: center; justify-content: center; color: #94a3b8; gap: 8px;">
                         <i class="fa-solid ${icon}" style="font-size: 40px; color: #38bdf8;"></i>
                         <span style="font-size: 11px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase;">${v.type || 'Rescue Vehicle'}</span>
                       </div>`;

                const actionCoordBtn = st.label === 'Available'
                    ? `<button type="button" class="btn btn-primary" style="flex: 1.3; padding: 8px 10px; font-size: 12px; font-weight: 700; background: #2563eb; border-color: #2563eb;" onclick="window.dashOpenAssignRescueVehicle(${v.id})">
                         <i class="fa-solid fa-truck-fast"></i> Coordinate / Assign
                       </button>`
                    : (st.label === 'On Duty'
                        ? `<button type="button" class="btn btn-primary" style="flex: 1.3; padding: 8px 10px; font-size: 12px; font-weight: 700; background: #16a34a; border-color: #16a34a;" onclick="window.dashReturnRescueVehicle(${v.id})">
                             <i class="fa-solid fa-rotate-left"></i> Mark Returned
                           </button>`
                        : '');

                return `
                    <div style="background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 14px; overflow: hidden; box-shadow: var(--shadow-sm); display: flex; flex-direction: column;">
                        <div style="position: relative;">
                            ${photoHtml}
                            <span style="position: absolute; top: 10px; right: 10px; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 800; background: ${st.bg}; color: ${st.color}; border: 1px solid ${st.border}; box-shadow: 0 2px 6px rgba(0,0,0,0.18);">
                                ● ${st.label}
                            </span>
                            <span style="position: absolute; bottom: 10px; left: 10px; padding: 3px 9px; border-radius: 6px; font-size: 11px; font-weight: 800; background: rgba(15, 23, 42, 0.85); color: #ffffff; font-family: monospace; letter-spacing: 0.5px;">
                                ${plate}
                            </span>
                        </div>
                        <div style="padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; flex: 1;">
                            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                                <div>
                                    <div style="font-size: 16px; font-weight: 800; color: var(--text-primary);">${v.name}</div>
                                    <div style="font-size: 12px; color: var(--text-secondary); font-weight: 600;">
                                        <i class="fa-solid ${icon}" style="color: #2563eb; margin-right: 4px;"></i> ${v.type || 'Rescue Vehicle'}
                                    </div>
                                </div>
                                <span style="padding: 3px 8px; border-radius: 6px; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; font-size: 11px; font-weight: 800; white-space: nowrap;">
                                    Brgy. ${brgy}
                                </span>
                            </div>

                            <div style="display: flex; flex-wrap: wrap; gap: 8px; font-size: 11px; color: var(--text-secondary); margin-top: 2px;">
                                ${v.capacity ? `<span style="background: var(--bg-body); padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border-color);"><i class="fa-solid fa-users"></i> Capacity: <strong>${v.capacity}</strong></span>` : ''}
                                ${v.current_incident_id ? `<span style="background: #fff7ed; color: #c2410c; padding: 3px 8px; border-radius: 6px; border: 1px solid #fed7aa; font-weight: 700;"><i class="fa-solid fa-bell"></i> Incident: ${v.current_incident_id}</span>` : ''}
                            </div>

                            ${v.description ? `<div style="font-size: 12px; color: var(--text-secondary); background: var(--bg-body); padding: 8px 10px; border-radius: 8px; line-height: 1.4;">${v.description}</div>` : ''}

                            <div style="display: flex; gap: 8px; margin-top: auto; padding-top: 10px; border-top: 1px solid var(--border-color);">
                                ${actionCoordBtn}
                                ${canManage ? `
                                    <button type="button" class="btn btn-secondary" style="flex: 0.8; padding: 8px 10px; font-size: 12px; font-weight: 700;" onclick="window.dashEditRescueVehicle(${v.id})">
                                        <i class="fa-solid fa-pen"></i> Edit
                                    </button>
                                    <button type="button" class="btn btn-secondary" style="flex: 0.8; padding: 8px 10px; font-size: 12px; font-weight: 700; color: #dc2626; border-color: rgba(220,38,38,0.25); background: rgba(220,38,38,0.06);" onclick="window.dashDeleteRescueVehicle(${v.id})">
                                        <i class="fa-solid fa-trash"></i> Delete
                                    </button>
                                ` : ''}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        // Render Assignment & Return History Table
        if (histTbody) {
            const activeIds = new Set((this.rescue_vehicles || []).filter(v => v.is_active !== 0).map(v => Number(v.id)));
            const scopedHistory = (this.rescue_vehicle_assignments || []).filter(h => {
                if (isBrgyAdmin && myBrgyKey) return normKey(h.barangay) === myBrgyKey;
                if (!isBrgyAdmin && brgyFilter !== 'all') return normKey(h.barangay) === normKey(brgyFilter);
                return true;
            });

            if (scopedHistory.length === 0) {
                histTbody.innerHTML = `<tr><td colspan="8" class="text-center" style="padding: 20px; color: var(--text-muted);">No vehicle assignment records yet.</td></tr>`;
            } else {
                histTbody.innerHTML = scopedHistory.map(h => {
                    const assignedTime = h.assigned_at ? new Date(Number(h.assigned_at)).toLocaleString() : '-';
                    const returnedTime = h.returned_at ? new Date(Number(h.returned_at)).toLocaleString() : '<span style="color:#ea580c; font-weight:700;">Active / On Duty</span>';
                    const isRemoved = !activeIds.has(Number(h.vehicle_id));
                    const removedBadge = isRemoved
                        ? `<span style="display:inline-block; margin-left:6px; padding:1px 6px; border-radius:4px; background:#fee2e2; color:#991b1b; font-size:10px; font-weight:700;">Removed from Active List</span>`
                        : '';
                    return `
                        <tr>
                            <td style="font-size:12px;">${assignedTime}</td>
                            <td>
                                <strong>${h.vehicle_name}</strong> (${h.plate_number})${removedBadge}
                                ${h.remarks ? `<div style="font-size:11px; color:var(--text-secondary);">${h.remarks}</div>` : ''}
                            </td>
                            <td><strong>Brgy. ${h.barangay}</strong></td>
                            <td><span class="status-pill" style="font-size:11px; font-weight:700;">${h.action}</span></td>
                            <td style="font-family:monospace; font-size:12px;">${h.incident_id || '-'}</td>
                            <td style="font-size:12px;">${h.previous_status ? `${h.previous_status} &rarr; ` : ''}<strong>${h.new_status}</strong></td>
                            <td style="font-size:12px;">${h.assigned_by || 'Official'}</td>
                            <td style="font-size:12px;">${returnedTime}</td>
                        </tr>
                    `;
                }).join('');
            }
        }
    }

    openAddRescueVehicleModal() {
        const modal = document.getElementById("modal-rescue-vehicle");
        const title = document.getElementById("rv-modal-title");
        const form = document.getElementById("rescue-vehicle-form");
        const brgyInput = document.getElementById("rv-form-barangay");
        const previewBox = document.getElementById("rv-form-photo-preview-box");

        if (form) form.reset();
        document.getElementById("rv-form-id").value = "";
        this.currentEditingVehiclePhoto = null;
        if (previewBox) previewBox.classList.add("hidden");
        if (title) title.innerHTML = `<i class="fa-solid fa-van-shuttle" style="color: #dc2626;"></i> Add Rescue Vehicle`;

        if (brgyInput) {
            if (this.user && this.user.type === 'barangay_admin') {
                brgyInput.value = this.user.barangay || 'Buneg';
                brgyInput.readOnly = true;
                brgyInput.style.background = "#f1f5f9";
            } else {
                brgyInput.value = "";
                brgyInput.readOnly = false;
                brgyInput.style.background = "";
            }
        }

        if (modal) modal.classList.remove("hidden");
        document.body.style.overflow = "hidden";
    }

    openEditRescueVehicleModal(id) {
        const vehicle = (this.rescue_vehicles || []).find(v => Number(v.id) === Number(id));
        if (!vehicle) return;

        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        if (this.user && this.user.type === 'barangay_admin' && normKey(vehicle.barangay) !== normKey(this.user.barangay)) {
            alert("Access denied: You can only edit rescue vehicles assigned to your barangay.");
            return;
        }

        const modal = document.getElementById("modal-rescue-vehicle");
        const title = document.getElementById("rv-modal-title");
        const brgyInput = document.getElementById("rv-form-barangay");
        const previewBox = document.getElementById("rv-form-photo-preview-box");
        const previewImg = document.getElementById("rv-form-photo-preview");
        const photoInput = document.getElementById("rv-form-photo");

        if (title) title.innerHTML = `<i class="fa-solid fa-pen-to-square" style="color: #2563eb;"></i> Edit Rescue Vehicle`;
        document.getElementById("rv-form-id").value = vehicle.id;
        document.getElementById("rv-form-name").value = vehicle.name || "";
        document.getElementById("rv-form-type").value = vehicle.type || "Rescue Vehicle";
        document.getElementById("rv-form-plate").value = vehicle.plate_number || vehicle.number || "";
        document.getElementById("rv-form-status").value = this.getVehicleStatusStyle(vehicle.status).label;
        document.getElementById("rv-form-capacity").value = vehicle.capacity || "";
        document.getElementById("rv-form-description").value = vehicle.description || "";
        if (photoInput) photoInput.value = "";

        if (brgyInput) {
            brgyInput.value = vehicle.barangay || vehicle.agency || "";
            if (this.user && this.user.type === 'barangay_admin') {
                brgyInput.readOnly = true;
                brgyInput.style.background = "#f1f5f9";
            } else {
                brgyInput.readOnly = false;
                brgyInput.style.background = "";
            }
        }

        this.currentEditingVehiclePhoto = vehicle.photo_url || null;
        if (this.currentEditingVehiclePhoto && previewImg && previewBox) {
            previewImg.src = this.currentEditingVehiclePhoto;
            previewBox.classList.remove("hidden");
        } else if (previewBox) {
            previewBox.classList.add("hidden");
        }

        if (modal) modal.classList.remove("hidden");
        document.body.style.overflow = "hidden";
    }

    closeRescueVehicleModal() {
        const modal = document.getElementById("modal-rescue-vehicle");
        if (modal) modal.classList.add("hidden");
        document.body.style.overflow = "";
    }

    async handleSaveRescueVehicle() {
        const idVal = document.getElementById("rv-form-id").value;
        const isEdit = Boolean(idVal);
        const name = document.getElementById("rv-form-name").value.trim();
        const type = document.getElementById("rv-form-type").value;
        const plate_number = document.getElementById("rv-form-plate").value.trim().toUpperCase();
        const barangay = document.getElementById("rv-form-barangay").value.trim();
        const status = document.getElementById("rv-form-status").value;
        const capacity = document.getElementById("rv-form-capacity").value.trim();
        const description = document.getElementById("rv-form-description").value.trim();

        if (!name || !type || !plate_number || !barangay) {
            alert("Please fill in all required fields (Vehicle Name, Type, Plate Number, and Assigned Barangay).");
            return;
        }

        const btn = document.getElementById("btn-save-rv-submit");
        const ogHtml = btn ? btn.innerHTML : "";
        if (btn) {
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
            btn.disabled = true;
        }

        const token = this.getAuthToken();
        const url = isEdit ? `/api/rescue-vehicles/${encodeURIComponent(idVal)}` : `/api/rescue-vehicles`;
        const method = isEdit ? "PUT" : "POST";

        try {
            const res = await fetch(url, {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { "Authorization": `Bearer ${token}` } : {})
                },
                body: JSON.stringify({
                    name,
                    type,
                    plate_number,
                    barangay,
                    status,
                    capacity,
                    description,
                    photo_url: this.currentEditingVehiclePhoto
                })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                this.closeRescueVehicleModal();
                await this.loadRescueVehicles();
            } else {
                alert("Failed to save rescue vehicle: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Error saving rescue vehicle:", e);
            alert("Network error while saving rescue vehicle.");
        } finally {
            if (btn) {
                btn.innerHTML = ogHtml || '<i class="fa-solid fa-floppy-disk"></i> Save Rescue Vehicle';
                btn.disabled = false;
            }
        }
    }

    async deleteRescueVehicle(id) {
        const vehicle = (this.rescue_vehicles || []).find(v => Number(v.id) === Number(id));
        if (!vehicle) return;

        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        if (this.user && this.user.type === 'barangay_admin' && normKey(vehicle.barangay) !== normKey(this.user.barangay)) {
            alert("Access denied: You cannot delete a rescue vehicle assigned to another barangay.");
            return;
        }

        const confirmed = confirm(`Are you sure you want to remove "${vehicle.name}" (${vehicle.plate_number || vehicle.number} — Brgy. ${vehicle.barangay}) from the active rescue vehicle list?\n\nNote: Past assignment and return history for this vehicle will be preserved.`);
        if (!confirmed) return;

        const token = this.getAuthToken();
        try {
            const res = await fetch(`/api/rescue-vehicles/${encodeURIComponent(id)}`, {
                method: "DELETE",
                headers: token ? { "Authorization": `Bearer ${token}` } : {}
            });
            const data = await res.json();
            if (res.ok && data.success) {
                this.rescue_vehicles = (this.rescue_vehicles || []).filter(v => Number(v.id) !== Number(id));
                this.renderRescueVehiclesDashboard();
            } else {
                alert("Failed to delete rescue vehicle: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Failed to delete rescue vehicle:", e);
            alert("Network error while deleting rescue vehicle.");
        }
    }

    openAssignRescueVehicleModal(id) {
        const vehicle = (this.rescue_vehicles || []).find(v => Number(v.id) === Number(id));
        if (!vehicle) return;

        const modal = document.getElementById("modal-assign-rescue-vehicle");
        const idInput = document.getElementById("assign-rv-vehicle-id");
        const summaryEl = document.getElementById("assign-rv-vehicle-summary");
        const incSelect = document.getElementById("assign-rv-incident-select");
        const remarksEl = document.getElementById("assign-rv-remarks");
        const chkEl = document.getElementById("assign-rv-confirm-checkbox");

        if (idInput) idInput.value = vehicle.id;
        if (remarksEl) remarksEl.value = "";
        if (chkEl) chkEl.checked = false;

        if (summaryEl) {
            summaryEl.innerHTML = `
                <div style="font-weight: 800; font-size: 14px;">${vehicle.name} (${vehicle.plate_number || vehicle.number})</div>
                <div style="font-size: 12px; margin-top: 2px;">Type: <strong>${vehicle.type}</strong> &bull; Assigned Barangay: <strong>Brgy. ${vehicle.barangay}</strong></div>
            `;
        }

        if (incSelect) {
            const activeIncidents = (this.incidents || []).filter(i => !['resolved', 'closed', 'cancelled', 'draft'].includes(String(i.status || '').toLowerCase()));
            let opts = `<option value="">-- General Emergency Deployment / Standby --</option>`;
            activeIncidents.forEach(inc => {
                opts += `<option value="${inc.id}">${inc.id} — Brgy. ${inc.barangay || 'Pozorrubio'} (${this.formatCategoryLabel(inc)})</option>`;
            });
            incSelect.innerHTML = opts;
        }

        if (modal) modal.classList.remove("hidden");
        document.body.style.overflow = "hidden";
    }

    closeAssignRescueVehicleModal() {
        const modal = document.getElementById("modal-assign-rescue-vehicle");
        if (modal) modal.classList.add("hidden");
        document.body.style.overflow = "";
    }

    async handleConfirmAssignRescueVehicle() {
        const vehicleId = document.getElementById("assign-rv-vehicle-id").value;
        const incident_id = document.getElementById("assign-rv-incident-select").value;
        const remarks = document.getElementById("assign-rv-remarks").value.trim();
        const confirmed = document.getElementById("assign-rv-confirm-checkbox").checked;

        if (!confirmed) {
            alert("Please check the authorization confirmation box before assigning this vehicle.");
            return;
        }

        const token = this.getAuthToken();
        try {
            const res = await fetch(`/api/rescue-vehicles/${encodeURIComponent(vehicleId)}/assign`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { "Authorization": `Bearer ${token}` } : {})
                },
                body: JSON.stringify({ incident_id: incident_id || null, confirmed: true, remarks })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                this.closeAssignRescueVehicleModal();
                await this.loadRescueVehicles();
            } else {
                alert("Failed to assign vehicle: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Failed to assign vehicle:", e);
            alert("Network error while assigning vehicle.");
        }
    }

    async returnRescueVehicle(id) {
        const vehicle = (this.rescue_vehicles || []).find(v => Number(v.id) === Number(id));
        if (!vehicle) return;

        const confirmed = confirm(`Mark "${vehicle.name}" (${vehicle.plate_number || vehicle.number}) as Returned and Available?`);
        if (!confirmed) return;

        const token = this.getAuthToken();
        try {
            const res = await fetch(`/api/rescue-vehicles/${encodeURIComponent(id)}/return`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { "Authorization": `Bearer ${token}` } : {})
                },
                body: JSON.stringify({
                    status: "Available",
                    remarks: "Returned from emergency duty and marked Available"
                })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                await this.loadRescueVehicles();
            } else {
                alert("Failed to return vehicle: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Failed to return vehicle:", e);
            alert("Network error while returning vehicle.");
        }
    }

    getBarangayDefaultCenter() {
        const brgyName = (this.user && this.user.barangay) ? String(this.user.barangay).trim().toLowerCase() : 'buneg';
        if (window.POZORRUBIO_BARANGAYS && Array.isArray(window.POZORRUBIO_BARANGAYS)) {
            const found = window.POZORRUBIO_BARANGAYS.find(b => b.name.toLowerCase() === brgyName);
            if (found && found.lat && found.lng) {
                return { lat: Number(found.lat), lng: Number(found.lng) };
            }
        }
        if (brgyName === 'buneg') return { lat: 16.1187, lng: 120.5668 };
        return { lat: POZORRUBIO_PLAZA.lat, lng: POZORRUBIO_PLAZA.lng };
    }

    getFloodSeverityStyle(severity) {
        const sev = (severity || 'high').toLowerCase();
        if (sev === 'critical') {
            return { color: '#dc2626', fillColor: '#ef4444', fillOpacity: 0.40, label: 'Critical (Chest–Roof Deep)' };
        }
        if (sev === 'moderate') {
            return { color: '#ca8a04', fillColor: '#eab308', fillOpacity: 0.35, label: 'Moderate (Knee Deep)' };
        }
        if (sev === 'low') {
            return { color: '#16a34a', fillColor: '#22c55e', fillOpacity: 0.34, label: 'Low (Ankle Deep / Passable)' };
        }
        return { color: '#ea580c', fillColor: '#f97316', fillOpacity: 0.36, label: 'High (Waist Deep)' };
    }

    buildCurrentFloodGeoJSON() {
        const coords = Array.isArray(this.currentFloodDrawCoords) ? this.currentFloodDrawCoords : [];
        if (coords.length < 3) return null;
        const ring = coords.map(pt => [Number(Number(pt[1]).toFixed(6)), Number(Number(pt[0]).toFixed(6))]);
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
            ring.push([first[0], first[1]]);
        }
        return {
            type: 'Polygon',
            coordinates: [ring]
        };
    }

    readFileAsDataUrl(fileInputId) {
        return new Promise((resolve) => {
            const el = document.getElementById(fileInputId);
            if (!el || !el.files || !el.files[0]) {
                return resolve(null);
            }
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(el.files[0]);
        });
    }

    initFloodDrawControls() {
        const toolBtns = document.querySelectorAll(".flood-draw-tool-btn");
        toolBtns.forEach(btn => {
            btn.addEventListener("click", () => {
                const mode = btn.getAttribute("data-draw-mode");
                this.setFloodDrawMode(mode);
            });
        });

        const btnClear = document.getElementById("btn-clear-flood-shape");
        if (btnClear) {
            btnClear.addEventListener("click", () => this.clearFloodDrawShape());
        }

        const sevSelect = document.getElementById("brgy-flood-severity");
        if (sevSelect) {
            sevSelect.addEventListener("change", () => {
                this.updateFloodDrawPreview();
            });
        }

        // Modal open/close & option switching
        const btnOpenModal = document.getElementById("btn-open-brgy-report-modal") || document.getElementById("btn-open-brgy-emergency-modal");
        if (btnOpenModal) {
            btnOpenModal.addEventListener("click", () => {
                if (this.isEmergencyModalOpen()) return;
                this.openBarangayEmergencyModal({
                    manual: true,
                    barangay: (this.user && this.user.barangay) || 'Buneg',
                    timestamp: Date.now()
                });
            });
        }

        const btnCloseModal = document.getElementById("btn-close-brgy-emergency-modal");
        if (btnCloseModal) {
            btnCloseModal.addEventListener("click", () => {
                this.closeBarangayEmergencyModal({ submitted: false });
            });
        }

        const btnChoiceFlood = document.getElementById("btn-choice-flood-report");
        if (btnChoiceFlood) {
            btnChoiceFlood.addEventListener("click", () => {
                this.switchEmergencyModalView('flood');
            });
        }

        const btnChoiceAssist = document.getElementById("btn-choice-assistance-request");
        if (btnChoiceAssist) {
            btnChoiceAssist.addEventListener("click", () => {
                this.switchEmergencyModalView('assist');
            });
        }

        const btnBackFromFlood = document.getElementById("btn-back-from-flood-form") || document.getElementById("btn-back-to-choice-from-flood");
        if (btnBackFromFlood) {
            btnBackFromFlood.addEventListener("click", () => {
                this.switchEmergencyModalView('choice');
            });
        }

        const btnBackFromAssist = document.getElementById("btn-back-from-assist-form") || document.getElementById("btn-back-to-choice-from-assist");
        if (btnBackFromAssist) {
            btnBackFromAssist.addEventListener("click", () => {
                this.switchEmergencyModalView('choice');
            });
        }

        const btnFloodGps = document.getElementById("btn-flood-use-gps");
        if (btnFloodGps) {
            btnFloodGps.addEventListener("click", () => {
                this.locateFloodMapGps();
            });
        }

        const btnAssistGps = document.getElementById("btn-assist-use-gps");
        if (btnAssistGps) {
            btnAssistGps.addEventListener("click", () => {
                this.locateAssistanceGps();
            });
        }

        const btnAssistSearch = document.getElementById("btn-assist-map-search");
        const assistSearchInput = document.getElementById("brgy-assist-map-search");
        if (btnAssistSearch) {
            btnAssistSearch.addEventListener("click", () => {
                this.searchAssistLocation();
            });
        }
        if (assistSearchInput) {
            assistSearchInput.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    this.searchAssistLocation();
                }
            });
        }

        const btnRefreshBrgyDash = document.getElementById("btn-refresh-brgy-dashboard");
        if (btnRefreshBrgyDash) {
            btnRefreshBrgyDash.addEventListener("click", () => {
                this.loadBarangayDashboardState();
            });
        }

        const btnSimEsp32 = document.getElementById("btn-simulate-esp32-trigger");
        if (btnSimEsp32) {
            btnSimEsp32.addEventListener("click", async () => {
                // Prevent duplicate/spam clicks if modal is already open or request is in flight
                if (this.isEmergencyModalOpen() || this.isSimulatingHardwareTrigger) return;
                this.isSimulatingHardwareTrigger = true;
                btnSimEsp32.disabled = true;

                const brgy = (this.user && this.user.barangay) || 'Buneg';
                try {
                    const res = await fetch("/api/hardware/trigger", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            device_id: "ALERTO-DEMO-01",
                            secret_token: "demo_secret_key_123",
                            barangay: brgy,
                            event_nonce: "SIM-BTN-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6),
                            press_seq: Date.now() % 10000
                        })
                    });
                    const data = await res.json();
                    // Only open modal if not deduplicated/already-open (socket handler may already have opened it)
                    if (data && data.event && !data.duplicate && !data.modal_already_open && !this.isEmergencyModalOpen()) {
                        this.handleHardwareButtonPressed(data.event);
                    }
                } catch (e) {
                    if (!this.isEmergencyModalOpen()) {
                        this.handleHardwareButtonPressed({
                            id: 'HW-SIM-' + Date.now(),
                            device_id: 'ALERTO-DEMO-01',
                            barangay: brgy,
                            timestamp: Date.now()
                        });
                    }
                } finally {
                    this.isSimulatingHardwareTrigger = false;
                    if (!this.isEmergencyModalOpen()) {
                        btnSimEsp32.disabled = false;
                    }
                }
            });
        }
    }

    isEmergencyModalOpen() {
        const modal = document.getElementById("modal-brgy-emergency-report");
        return Boolean(this.isEmergencyModalActive || (modal && !modal.classList.contains("hidden")));
    }

    setEmergencyTriggerButtonsDisabled(disabled) {
        const btnOpen = document.getElementById("btn-open-brgy-report-modal") || document.getElementById("btn-open-brgy-emergency-modal");
        const btnSim = document.getElementById("btn-simulate-esp32-trigger");
        [btnOpen, btnSim].forEach(btn => {
            if (!btn) return;
            btn.disabled = Boolean(disabled);
            btn.style.opacity = disabled ? "0.55" : "";
            btn.style.pointerEvents = disabled ? "none" : "";
        });
    }

    openBarangayEmergencyModal(triggerEvent) {
        const modal = document.getElementById("modal-brgy-emergency-report");
        if (!modal) return false;

        // Hard anti-spam guard: never open a second modal or reset an already-open modal
        if (this.isEmergencyModalOpen()) {
            return false;
        }

        // Prevent accidental instant re-trigger right after clicking a button (400ms debounce)
        const now = Date.now();
        if (now - this.lastEmergencyModalActionTs < 400) {
            return false;
        }
        this.lastEmergencyModalActionTs = now;
        this.isEmergencyModalActive = true;
        this.setEmergencyTriggerButtonsDisabled(true);

        // Blur trigger button so Enter/Space keys inside the modal cannot re-fire the underlying button
        if (document.activeElement && typeof document.activeElement.blur === "function") {
            document.activeElement.blur();
        }

        const brgy = (triggerEvent && triggerEvent.barangay) || (this.user && this.user.barangay) || 'Buneg';
        const devId = (triggerEvent && triggerEvent.device_id) || 'ESP32-GPIO16';
        const timeStr = new Date((triggerEvent && (triggerEvent.pressed_at || triggerEvent.timestamp)) || Date.now()).toLocaleString();
        const badge = document.getElementById("brgy-modal-event-meta") || document.getElementById("brgy-modal-trigger-meta");
        if (badge) {
            badge.textContent = triggerEvent && triggerEvent.manual
                ? `Barangay ${brgy} Official Manual Report (${timeStr})`
                : `ESP32 Physical Button Triggered • Device: ${devId} • Brgy. ${brgy} • ${timeStr}`;
        }

        this.switchEmergencyModalView('choice');
        modal.classList.remove("hidden");
        document.body.style.overflow = "hidden";

        // Inform backend that the emergency modal is currently open so physical ESP32 presses won't spam
        if (this.socket && this.socket.connected) {
            this.socket.emit('barangay-emergency-modal-state', { open: true });
        }

        // Acknowledge receipt of the button event to the backend (does NOT submit any report)
        if (triggerEvent && triggerEvent.id && !String(triggerEvent.id).startsWith('HW-SIM-')) {
            const token = this.getAuthToken();
            if (token) {
                fetch(`/api/barangay/hardware-events/${encodeURIComponent(triggerEvent.id)}/acknowledge`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${token}`
                    },
                    body: JSON.stringify({ status: "acknowledged" })
                }).catch(() => {});
            }
        }
        return true;
    }

    closeBarangayEmergencyModal(options = {}) {
        const modal = document.getElementById("modal-brgy-emergency-report");
        const wasOpen = this.isEmergencyModalOpen();
        const eventIdToDismiss = this.activeHardwareEventId;

        this.isEmergencyModalActive = false;
        this.activeHardwareEventId = null;
        this.lastEmergencyModalActionTs = Date.now();

        if (modal) {
            modal.classList.add("hidden");
        }
        document.body.style.overflow = "";
        this.setEmergencyTriggerButtonsDisabled(false);

        // Inform backend that the emergency modal is now closed
        if (this.socket && this.socket.connected) {
            this.socket.emit('barangay-emergency-modal-state', { open: false });
        }

        // If closed manually without submitting, dismiss active hardware event(s) on backend so it never re-opens
        if (wasOpen && !options.submitted && this.user && this.user.type === 'barangay_admin') {
            const token = this.getAuthToken();
            if (token) {
                const targetId = (eventIdToDismiss && !String(eventIdToDismiss).startsWith('HW-SIM-'))
                    ? eventIdToDismiss
                    : 'active';
                fetch(`/api/barangay/hardware-events/${encodeURIComponent(targetId)}/acknowledge`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${token}`
                    },
                    body: JSON.stringify({ status: "dismissed" })
                }).catch(() => {});
            }
        }
    }

    switchEmergencyModalView(viewName) {
        const choiceView = document.getElementById("brgy-report-choice-view");
        const floodView = document.getElementById("brgy-flood-report-form-view");
        const assistView = document.getElementById("brgy-assistance-form-view");

        if (choiceView) choiceView.classList.toggle("hidden", viewName !== 'choice');
        if (floodView) floodView.classList.toggle("hidden", viewName !== 'flood');
        if (assistView) assistView.classList.toggle("hidden", viewName !== 'assist');

        const brgyName = (this.user && this.user.barangay) ? `Barangay ${this.user.barangay}` : 'Barangay Buneg';
        const center = this.getBarangayDefaultCenter();

        if (viewName === 'flood') {
            const locInput = document.getElementById("brgy-flood-location");
            if (locInput && !locInput.value) locInput.value = `${brgyName} Flooded Zone`;
            setTimeout(() => {
                this.initFloodDrawMap();
                if (this.floodDrawMap) {
                    this.floodDrawMap.invalidateSize();
                }
                this.setFloodDrawMode('polygon');
            }, 90);
        } else if (viewName === 'assist') {
            setTimeout(() => {
                this.initAssistLocationMap();
                if (this.assistMap) {
                    this.assistMap.invalidateSize();
                }
            }, 90);
        }
    }

    initAssistLocationMap() {
        const container = document.getElementById("brgy-assist-map");
        if (!container) return;
        if (this.assistMap) {
            this.assistMap.invalidateSize();
            return;
        }

        const center = this.getBarangayDefaultCenter();
        this.assistMap = L.map("brgy-assist-map", {
            center: [center.lat, center.lng],
            zoom: 16,
            attributionControl: false
        });

        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19
        }).addTo(this.assistMap);

        this.assistMap.on("click", (e) => {
            this.setAssistMapPin(e.latlng.lat, e.latlng.lng);
        });
    }

    setAssistMapPin(lat, lng, customLabel = null) {
        const numLat = Number(lat);
        const numLng = Number(lng);
        if (isNaN(numLat) || isNaN(numLng)) return;

        if (!this.assistMap) this.initAssistLocationMap();
        this.assistSelectedLatLng = { lat: numLat, lng: numLng };

        const latInput = document.getElementById("brgy-assist-lat");
        const lngInput = document.getElementById("brgy-assist-lng");
        if (latInput) latInput.value = numLat.toFixed(6);
        if (lngInput) lngInput.value = numLng.toFixed(6);

        const pinIcon = L.divIcon({
            className: 'assist-pin-marker',
            html: `<div style="color:#dc2626; font-size:34px; line-height:1; text-shadow:0 3px 8px rgba(0,0,0,0.45); transform:translate(-50%,-100%);"><i class="fa-solid fa-location-dot"></i></div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0]
        });

        if (this.assistPinMarker && this.assistMap) {
            this.assistPinMarker.setLatLng([numLat, numLng]);
        } else if (this.assistMap) {
            this.assistPinMarker = L.marker([numLat, numLng], {
                icon: pinIcon,
                draggable: true
            }).addTo(this.assistMap);

            this.assistPinMarker.on("dragend", (ev) => {
                const pos = ev.target.getLatLng();
                this.setAssistMapPin(pos.lat, pos.lng);
            });
        }

        if (this.assistMap) {
            const currentZoom = this.assistMap.getZoom();
            this.assistMap.setView([numLat, numLng], Math.max(currentZoom, 16));
        }

        const pinStatusEl = document.getElementById("brgy-assist-pin-status");
        if (pinStatusEl) {
            pinStatusEl.textContent = "Pin selected (drag to adjust)";
            pinStatusEl.style.color = "#4ade80";
        }

        this.reverseGeocodeAssistPin(numLat, numLng, customLabel);
    }

    clearAssistMapPin() {
        this.assistSelectedLatLng = null;
        this.assistLastAutoAddress = '';
        const latInput = document.getElementById("brgy-assist-lat");
        const lngInput = document.getElementById("brgy-assist-lng");
        if (latInput) latInput.value = "";
        if (lngInput) lngInput.value = "";

        if (this.assistPinMarker && this.assistMap) {
            this.assistMap.removeLayer(this.assistPinMarker);
            this.assistPinMarker = null;
        }
        const pinStatusEl = document.getElementById("brgy-assist-pin-status");
        if (pinStatusEl) {
            pinStatusEl.textContent = "No pin selected";
            pinStatusEl.style.color = "#fde047";
        }
        const addrEl = document.getElementById("brgy-assist-selected-address");
        if (addrEl) {
            addrEl.textContent = "Tap or click on the map to drop a location pin.";
        }
        const searchResEl = document.getElementById("brgy-assist-search-results");
        if (searchResEl) {
            searchResEl.classList.add("hidden");
            searchResEl.innerHTML = "";
        }
    }

    async reverseGeocodeAssistPin(lat, lng, customLabel = null) {
        const seq = ++this.assistGeocodeSeq;
        const addrEl = document.getElementById("brgy-assist-selected-address");
        const locInput = document.getElementById("brgy-assist-location");

        if (addrEl) {
            addrEl.textContent = customLabel ? customLabel : "Resolving pinned address...";
        }

        let resolvedAddress = customLabel || "";
        try {
            const res = await fetch(`/api/geocode/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
            if (res.ok) {
                const data = await res.json();
                if (seq !== this.assistGeocodeSeq) return;
                if (data && data.formattedAddress) {
                    resolvedAddress = customLabel
                        ? `${customLabel} — ${data.formattedAddress}`
                        : data.formattedAddress;
                } else if (data && data.barangay) {
                    resolvedAddress = customLabel || `Barangay ${data.barangay}, Pozorrubio, Pangasinan`;
                }
            }
        } catch (e) {
            console.warn("Reverse geocoding fallback:", e);
        }

        if (seq !== this.assistGeocodeSeq) return;
        if (!resolvedAddress) {
            const brgy = (this.user && this.user.barangay) ? `Barangay ${this.user.barangay}, Pozorrubio` : "Pozorrubio, Pangasinan";
            resolvedAddress = `Pinned location in ${brgy}`;
        }

        if (addrEl) {
            addrEl.textContent = resolvedAddress;
        }
        if (locInput) {
            const curVal = locInput.value.trim();
            if (!curVal || curVal === this.assistLastAutoAddress) {
                locInput.value = customLabel || resolvedAddress;
                this.assistLastAutoAddress = locInput.value;
            }
        }
    }

    async searchAssistLocation() {
        const input = document.getElementById("brgy-assist-map-search");
        const resultsEl = document.getElementById("brgy-assist-search-results");
        if (!input || !resultsEl) return;

        const query = input.value.trim();
        if (!query) {
            resultsEl.classList.add("hidden");
            resultsEl.innerHTML = "";
            return;
        }

        resultsEl.classList.remove("hidden");
        resultsEl.innerHTML = `<div style="padding:10px; font-size:12px; color:#64748b;"><i class="fa-solid fa-spinner fa-spin"></i> Searching "${query}" in Pozorrubio...</div>`;

        const matches = [];
        const qLower = query.toLowerCase();

        // Check local Pozorrubio barangays & known landmarks first
        if (window.POZORRUBIO_BARANGAYS && Array.isArray(window.POZORRUBIO_BARANGAYS)) {
            window.POZORRUBIO_BARANGAYS.forEach(b => {
                if (b.name && b.name.toLowerCase().includes(qLower) && b.lat && b.lng) {
                    matches.push({
                        label: `Barangay ${b.name}, Pozorrubio, Pangasinan`,
                        shortName: `Barangay ${b.name}`,
                        lat: Number(b.lat),
                        lng: Number(b.lng)
                    });
                }
            });
        }
        if (typeof LANDMARKS !== 'undefined' && Array.isArray(LANDMARKS)) {
            LANDMARKS.forEach(lm => {
                if (lm.name && lm.name.toLowerCase().includes(qLower)) {
                    matches.push({
                        label: `${lm.name}, Pozorrubio, Pangasinan`,
                        shortName: lm.name,
                        lat: Number(lm.lat),
                        lng: Number(lm.lng)
                    });
                }
            });
        }

        // Query OpenStreetMap Nominatim scoped to Pozorrubio, Pangasinan
        try {
            const searchQ = query.toLowerCase().includes('pozorrubio')
                ? `${query}, Pangasinan, Philippines`
                : `${query}, Pozorrubio, Pangasinan, Philippines`;
            const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(searchQ)}`;
            const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
            if (res.ok) {
                const items = await res.json();
                if (Array.isArray(items)) {
                    items.forEach(it => {
                        const lat = Number(it.lat);
                        const lng = Number(it.lon);
                        if (!isNaN(lat) && !isNaN(lng)) {
                            const label = it.display_name || query;
                            const shortName = label.split(',')[0].trim();
                            if (!matches.some(m => Math.abs(m.lat - lat) < 0.0002 && Math.abs(m.lng - lng) < 0.0002)) {
                                matches.push({ label, shortName, lat, lng });
                            }
                        }
                    });
                }
            }
        } catch (err) {
            console.warn("Map location search error:", err);
        }

        if (matches.length === 0) {
            resultsEl.innerHTML = `<div style="padding:10px; font-size:12px; color:#dc2626;">No matching Sitio, Purok, Street, or Landmark found. Click directly on the map to drop your pin.</div>`;
            return;
        }

        resultsEl.innerHTML = "";
        matches.slice(0, 6).forEach(item => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "assist-search-result-item";
            btn.innerHTML = `<i class="fa-solid fa-location-dot" style="color:#dc2626; margin-top:2px;"></i><span><strong>${item.shortName}</strong><br><span style="font-size:11px; color:#64748b;">${item.label}</span></span>`;
            btn.addEventListener("click", () => {
                this.setAssistMapPin(item.lat, item.lng, item.shortName);
                resultsEl.classList.add("hidden");
                resultsEl.innerHTML = "";
            });
            resultsEl.appendChild(btn);
        });
    }

    locateFloodMapGps() {
        const center = this.getBarangayDefaultCenter();
        const applyGps = (lat, lng, label) => {
            if (!this.floodDrawMap) this.initFloodDrawMap();
            if (this.floodDrawMap) {
                this.floodDrawMap.setView([lat, lng], 17);
                if (this.floodGpsMarker && this.floodDrawMap.hasLayer(this.floodGpsMarker)) {
                    this.floodDrawMap.removeLayer(this.floodGpsMarker);
                }
                this.floodGpsMarker = L.marker([lat, lng]).addTo(this.floodDrawMap)
                    .bindPopup(`<b>${label}</b><br>${lat.toFixed(5)}, ${lng.toFixed(5)}`).openPopup();
            }
        };

        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (pos) => applyGps(pos.coords.latitude, pos.coords.longitude, "Current GPS Location"),
                () => applyGps(center.lat, center.lng, `Barangay ${(this.user && this.user.barangay) || 'Buneg'} GPS Center`),
                { enableHighAccuracy: true, timeout: 5000 }
            );
        } else {
            applyGps(center.lat, center.lng, `Barangay ${(this.user && this.user.barangay) || 'Buneg'} GPS Center`);
        }
    }

    locateAssistanceGps() {
        const btn = document.getElementById("btn-assist-use-gps");
        const ogHtml = btn ? btn.innerHTML : "";
        if (!navigator.geolocation) {
            alert("Geolocation is not supported by this browser. Please click directly on the map to drop your location pin.");
            return;
        }
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Locating...';
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = ogHtml;
                }
                this.setAssistMapPin(pos.coords.latitude, pos.coords.longitude);
                if (this.assistMap) {
                    this.assistMap.setView([pos.coords.latitude, pos.coords.longitude], 17);
                }
            },
            (err) => {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = ogHtml;
                }
                alert(`Unable to retrieve your current GPS location (${err && err.message ? err.message : 'permission denied'}). Please allow location access or click directly on the map to drop a pin.`);
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    }

    setFloodDrawMode(mode) {
        this.floodDrawMode = mode || 'polygon';
        const toolBtns = document.querySelectorAll(".flood-draw-tool-btn");
        toolBtns.forEach(btn => {
            const isMatch = btn.getAttribute("data-draw-mode") === this.floodDrawMode;
            btn.classList.toggle("active", isMatch);
            if (isMatch) {
                btn.style.background = "#2563eb";
                btn.style.color = "white";
                btn.style.borderColor = "#2563eb";
            } else {
                btn.style.background = "var(--bg-card)";
                btn.style.color = "var(--text-primary)";
                btn.style.borderColor = "var(--border-color)";
            }
        });

        const pill = document.getElementById("flood-draw-status-pill");
        const tip = document.getElementById("flood-draw-instruction-text");
        const mapEl = document.getElementById("brgy-flood-draw-map");

        if (this.floodDrawMode === 'freehand') {
            if (pill) pill.textContent = "Mode: Freehand Polygon";
            if (tip) tip.textContent = "Hold left-click and drag on the map to trace a polygon around the flooded area.";
            if (mapEl) mapEl.style.cursor = "crosshair";
            if (this.floodDrawMap) this.floodDrawMap.dragging.disable();
        } else if (this.floodDrawMode === 'polygon') {
            if (pill) pill.textContent = "Mode: Draw Polygon";
            if (tip) tip.textContent = "Click points around the flooded area on the map to draw a polygon (minimum 3 points).";
            if (mapEl) mapEl.style.cursor = "crosshair";
            if (this.floodDrawMap) this.floodDrawMap.dragging.enable();
        } else if (this.floodDrawMode === 'edit') {
            if (pill) pill.textContent = "Mode: Edit Polygon";
            if (tip) tip.textContent = "Drag any blue vertex handle to reshape the polygon, or right-click a vertex to remove it.";
            if (mapEl) mapEl.style.cursor = "pointer";
            if (this.floodDrawMap) this.floodDrawMap.dragging.enable();
            this.rebuildEditableVertexMarkers();
        } else {
            if (pill) pill.textContent = "Mode: Move / Pan Map";
            if (tip) tip.textContent = "Drag the map to navigate, then select Draw Polygon or Edit Polygon above.";
            if (mapEl) mapEl.style.cursor = "grab";
            if (this.floodDrawMap) this.floodDrawMap.dragging.enable();
        }
    }

    rebuildEditableVertexMarkers() {
        this.clearVertexMarkers();
        if (!this.floodDrawMap || !Array.isArray(this.currentFloodDrawCoords)) return;

        this.currentFloodDrawCoords.forEach((pt, idx) => {
            const vertexIcon = L.divIcon({
                className: 'flood-vertex-handle',
                html: `<div style="width:14px; height:14px; border-radius:50%; background:#2563eb; border:2px solid #ffffff; box-shadow:0 2px 5px rgba(0,0,0,0.4); cursor:move;" title="Drag to move vertex #${idx + 1} (Right-click to delete)"></div>`,
                iconSize: [14, 14],
                iconAnchor: [7, 7]
            });
            const marker = L.marker([pt[0], pt[1]], {
                icon: vertexIcon,
                draggable: true
            }).addTo(this.floodDrawMap);

            marker.on('drag', (ev) => {
                const pos = ev.target.getLatLng();
                this.currentFloodDrawCoords[idx] = [Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6))];
                this.updateFloodDrawPreview();
            });

            marker.on('contextmenu', () => {
                if (this.currentFloodDrawCoords.length > 3) {
                    this.currentFloodDrawCoords.splice(idx, 1);
                    this.rebuildEditableVertexMarkers();
                    this.updateFloodDrawPreview();
                } else {
                    alert("A polygon must have at least 3 vertices. Use 'Delete Polygon' to remove the entire polygon.");
                }
            });

            this.floodVertexMarkers.push(marker);
        });
    }

    initFloodDrawMap() {
        const container = document.getElementById("brgy-flood-draw-map");
        if (!container) return;
        if (this.floodDrawMap) {
            this.floodDrawMap.invalidateSize();
            this.renderFloodZonesOnDrawMap();
            return;
        }

        const center = this.getBarangayDefaultCenter();
        this.floodDrawMap = L.map("brgy-flood-draw-map", {
            center: [center.lat, center.lng],
            zoom: 16,
            attributionControl: false
        });

        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19
        }).addTo(this.floodDrawMap);

        // Reference marker for the Barangay center
        const brgyName = (this.user && this.user.barangay) ? `Barangay ${this.user.barangay}` : "Barangay Center";
        L.marker([center.lat, center.lng]).addTo(this.floodDrawMap).bindPopup(`<b>${brgyName}</b><br>Draw flood polygon around affected areas.`);

        const locInput = document.getElementById("brgy-flood-location");
        if (locInput && !locInput.value) {
            locInput.value = `${brgyName} Flooded Area`;
        }

        // Mouse & Touch events for Freehand Polygon and Point-by-Point Polygon
        this.floodDrawMap.on("mousedown", (e) => {
            if (this.floodDrawMode === 'freehand') {
                this.isFreehandDrawing = true;
                this.currentFloodDrawShapeType = 'polygon';
                this.currentFloodDrawCoords = [[Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))]];
                this.clearVertexMarkers();
                this.updateFloodDrawPreview();
            }
        });

        this.floodDrawMap.on("mousemove", (e) => {
            if (this.floodDrawMode === 'freehand' && this.isFreehandDrawing) {
                const last = this.currentFloodDrawCoords[this.currentFloodDrawCoords.length - 1];
                if (!last || Math.hypot(e.latlng.lat - last[0], e.latlng.lng - last[1]) > 0.00012) {
                    this.currentFloodDrawCoords.push([Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))]);
                    this.updateFloodDrawPreview();
                }
            }
        });

        window.addEventListener("mouseup", () => {
            if (this.isFreehandDrawing) {
                this.isFreehandDrawing = false;
                this.rebuildEditableVertexMarkers();
                this.updateFloodDrawPreview();
            }
        });

        this.floodDrawMap.on("click", (e) => {
            if (this.floodDrawMode === 'polygon') {
                this.currentFloodDrawShapeType = 'polygon';
                this.currentFloodDrawCoords.push([Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))]);
                this.rebuildEditableVertexMarkers();
                this.updateFloodDrawPreview();
            }
        });

        this.setFloodDrawMode(this.floodDrawMode || 'polygon');
        this.renderFloodZonesOnDrawMap();
    }

    clearVertexMarkers() {
        if (this.floodVertexMarkers && this.floodDrawMap) {
            this.floodVertexMarkers.forEach(m => {
                if (this.floodDrawMap.hasLayer(m)) this.floodDrawMap.removeLayer(m);
            });
        }
        this.floodVertexMarkers = [];
    }

    clearFloodDrawShape() {
        this.currentFloodDrawShapeType = 'polygon';
        this.currentFloodDrawCoords = [];
        this.clearVertexMarkers();
        if (this.currentFloodDrawLayer && this.floodDrawMap) {
            if (this.floodDrawMap.hasLayer(this.currentFloodDrawLayer)) {
                this.floodDrawMap.removeLayer(this.currentFloodDrawLayer);
            }
            this.currentFloodDrawLayer = null;
        }
        const badge = document.getElementById("flood-draw-coords-badge");
        if (badge) {
            badge.textContent = "No polygon drawn yet";
            badge.style.color = "#fde047";
        }
        const geoPreview = document.getElementById("brgy-flood-geojson-preview");
        if (geoPreview) {
            geoPreview.value = "";
        }
    }

    updateFloodDrawPreview() {
        if (!this.floodDrawMap) return;
        if (this.currentFloodDrawLayer && this.floodDrawMap.hasLayer(this.currentFloodDrawLayer)) {
            this.floodDrawMap.removeLayer(this.currentFloodDrawLayer);
            this.currentFloodDrawLayer = null;
        }

        const sevEl = document.getElementById("brgy-flood-severity");
        const style = this.getFloodSeverityStyle(sevEl ? sevEl.value : 'high');
        const badge = document.getElementById("flood-draw-coords-badge");
        const geoPreview = document.getElementById("brgy-flood-geojson-preview");

        if (this.currentFloodDrawCoords.length > 0) {
            if (this.currentFloodDrawCoords.length >= 3) {
                this.currentFloodDrawLayer = L.polygon(this.currentFloodDrawCoords, {
                    color: style.color,
                    weight: 3,
                    fillColor: style.fillColor,
                    fillOpacity: style.fillOpacity
                }).addTo(this.floodDrawMap);
                if (badge) {
                    badge.textContent = `✅ Flood Polygon Ready (${this.currentFloodDrawCoords.length} vertices)`;
                    badge.style.color = "#4ade80";
                }
                const geojson = this.buildCurrentFloodGeoJSON();
                if (geoPreview && geojson) {
                    geoPreview.value = JSON.stringify(geojson);
                }
            } else {
                this.currentFloodDrawLayer = L.polyline(this.currentFloodDrawCoords, {
                    color: style.color,
                    weight: 3,
                    dashArray: "6, 4"
                }).addTo(this.floodDrawMap);
                if (badge) {
                    badge.textContent = `Add ${3 - this.currentFloodDrawCoords.length} more point(s) to close polygon`;
                    badge.style.color = "#fde047";
                }
                if (geoPreview) {
                    geoPreview.value = JSON.stringify({ vertices: this.currentFloodDrawCoords });
                }
            }
        }
    }

    handleHardwareButtonPressed(data) {
        if (!this.user || !data) return;
        const trigBrgy = (data && data.barangay) ? String(data.barangay).trim() : '';
        const myBrgy = (this.user.barangay || '').trim();

        // Strictly restrict button events to the assigned Barangay Admin dashboard
        if (this.user.type !== 'barangay_admin') {
            return;
        }
        if (myBrgy && trigBrgy && myBrgy.toLowerCase() !== trigBrgy.toLowerCase()) {
            return;
        }

        const eventId = data.id || data.event_nonce || null;

        // Hard anti-spam guard: if the modal is ALREADY open, ignore additional button presses completely
        if (this.isEmergencyModalOpen()) {
            if (eventId) this.handledHardwareEventIds.add(eventId);
            return;
        }

        // Prevent duplicate modals for the same hardware event ID
        if (eventId && this.handledHardwareEventIds.has(eventId)) {
            return;
        }
        if (eventId) {
            this.handledHardwareEventIds.add(eventId);
            this.activeHardwareEventId = eventId;
        }

        // Open the BARANGAY EMERGENCY REPORT modal (no automatic report submission or dispatch!)
        const opened = this.openBarangayEmergencyModal(data);
        if (!opened) return;

        this.playAlertSound();

        // Update banner & dashboard state (without re-checking pending_event)
        const banner = document.getElementById("brgy-hw-trigger-banner");
        const subtext = document.getElementById("brgy-hw-trigger-subtext");
        if (banner) {
            banner.classList.remove("hidden");
        }
        if (subtext) {
            const timeStr = new Date((data && (data.pressed_at || data.timestamp)) || Date.now()).toLocaleTimeString();
            subtext.textContent = `ESP32 Physical Button (${data.device_id || 'GPIO 16'}) pressed in Barangay ${trigBrgy || myBrgy} at ${timeStr}. Complete and manually submit the report in the modal.`;
        }

        this.loadBarangayDashboardState({ checkPendingEvent: false });
    }

    createFloodZoneLeafletLayer(zone, targetMap) {
        if (!zone || !targetMap || !Array.isArray(zone.coordinates) || zone.coordinates.length === 0) return null;
        const style = this.getFloodSeverityStyle(zone.severity);
        let shapeLayer = null;

        if (zone.shape_type === 'circle' && zone.coordinates[0] && zone.coordinates[0].length >= 2) {
            shapeLayer = L.circle([Number(zone.coordinates[0][0]), Number(zone.coordinates[0][1])], {
                radius: Number(zone.radius) || 180,
                color: style.color,
                weight: 3,
                fillColor: style.fillColor,
                fillOpacity: style.fillOpacity
            });
        } else if (zone.coordinates.length >= 3) {
            shapeLayer = L.polygon(zone.coordinates, {
                color: style.color,
                weight: 3,
                fillColor: style.fillColor,
                fillOpacity: style.fillOpacity
            });
        } else if (zone.coordinates.length >= 1) {
            shapeLayer = L.circle([Number(zone.coordinates[0][0]), Number(zone.coordinates[0][1])], {
                radius: 120,
                color: style.color,
                weight: 3,
                fillColor: style.fillColor,
                fillOpacity: style.fillOpacity
            });
        }

        if (!shapeLayer) return null;

        const timeStr = new Date(Number(zone.created_at) || zone.created_at || Date.now()).toLocaleString();
        const canClear = this.user && (this.user.type === 'mdrrmo_admin' || (this.user.type === 'barangay_admin' && String(this.user.barangay || '').toLowerCase() === String(zone.barangay || '').toLowerCase()));
        const clearBtnHtml = canClear
            ? `<div style="margin-top:8px;"><button onclick="window.dashDeleteFloodZone('${zone.id}')" style="width:100%; padding:5px 10px; border-radius:6px; border:none; background:#dc2626; color:white; font-size:11px; font-weight:700; cursor:pointer;"><i class="fa-solid fa-check"></i> Mark Flood Subsided / Remove</button></div>`
            : '';
        const photoHtml = zone.photo_url
            ? `<div style="margin:6px 0;"><img src="${zone.photo_url}" class="id-doc-preview-img" style="max-width:100%; max-height:110px; border-radius:6px; cursor:pointer;" /></div>`
            : '';

        const popupHtml = `
            <div style="min-width:220px; font-family:inherit;">
                <div style="font-weight:800; color:${style.color}; font-size:13px; margin-bottom:4px;">
                    🌊 FLOOD POLYGON: Brgy. ${zone.barangay}
                </div>
                <div style="font-size:12px; font-weight:700; color:#1e293b; margin-bottom:4px;">
                    📍 ${zone.location_label || `Barangay ${zone.barangay}`}
                </div>
                <div style="font-size:11px; color:#475569; margin-bottom:4px;">
                    <b>Severity:</b> ${style.label}
                </div>
                <div style="font-size:11px; color:#475569; margin-bottom:6px;">
                    <b>Status:</b> ${zone.status || 'Active'} ${zone.assigned_responder ? `• <b>Unit:</b> ${zone.assigned_responder}` : ''}
                </div>
                <div style="font-size:12px; color:#334155; background:#f8fafc; padding:6px 8px; border-radius:6px; border-left:3px solid ${style.color}; margin-bottom:6px;">
                    ${zone.description || 'Flooded area report.'}
                </div>
                ${photoHtml}
                <div style="font-size:10px; color:#64748b;">Reported: ${timeStr} by ${zone.created_by || 'Official'}</div>
                ${clearBtnHtml}
            </div>
        `;

        shapeLayer.bindPopup(popupHtml);
        shapeLayer.addTo(targetMap);
        return shapeLayer;
    }

    renderFloodZonesOnCommandMap() {
        if (!this.map) return;
        if (this.commandFloodZoneLayers) {
            this.commandFloodZoneLayers.forEach(l => {
                if (this.map.hasLayer(l)) this.map.removeLayer(l);
            });
        }
        this.commandFloodZoneLayers = [];
        this.commandFloodZoneLayerById = {};

        const activeZones = (this.flood_zones || []).filter(zone =>
            !['deleted', 'subsided', 'rejected', 'resolved'].includes(String(zone.status || 'active').toLowerCase())
        );

        activeZones.forEach(zone => {
            const layer = this.createFloodZoneLeafletLayer(zone, this.map);
            if (layer) {
                this.commandFloodZoneLayers.push(layer);
                if (zone.id) this.commandFloodZoneLayerById[zone.id] = layer;
            }
        });

        // Update floating Active Flooded Barangays pill bar on the Command Map
        const overlay = document.getElementById("map-active-floods-overlay");
        const pillsEl = document.getElementById("map-active-floods-pills");
        if (overlay && pillsEl) {
            if (activeZones.length === 0) {
                overlay.classList.add("hidden");
                pillsEl.innerHTML = "";
            } else {
                const sevRank = { low: 1, moderate: 2, high: 3, critical: 4 };
                const byBrgy = {};
                activeZones.forEach(z => {
                    const b = z.barangay || 'Unknown';
                    const sev = String(z.severity || 'high').toLowerCase();
                    if (!byBrgy[b]) byBrgy[b] = { barangay: b, count: 0, severity: sev, latestId: z.id };
                    byBrgy[b].count += 1;
                    if ((sevRank[sev] || 0) > (sevRank[byBrgy[b].severity] || 0)) {
                        byBrgy[b].severity = sev;
                        byBrgy[b].latestId = z.id;
                    }
                });
                const brgyList = Object.values(byBrgy);
                const labelPill = `
                    <span style="display:inline-flex; align-items:center; gap:6px; padding:5px 11px; border-radius:999px; background:rgba(15,23,42,0.88); color:#ffffff; font-size:11px; font-weight:800; box-shadow:0 2px 8px rgba(0,0,0,0.25);">
                        <i class="fa-solid fa-water" style="color:#38bdf8;"></i>
                        FLOODED BARANGAYS (${brgyList.length}):
                    </span>
                `;
                const brgyPills = brgyList.map(item => {
                    const st = this.getFloodSeverityStyle(item.severity);
                    return `
                        <button type="button" onclick="window.dashFocusFloodZone('${item.latestId}')" style="display:inline-flex; align-items:center; gap:5px; padding:5px 10px; border-radius:999px; border:1.5px solid ${st.color}; background:rgba(255,255,255,0.96); color:${st.color}; font-size:11px; font-weight:800; cursor:pointer; box-shadow:0 2px 8px rgba(0,0,0,0.2);">
                            <span>Brgy. ${item.barangay}</span>
                            <span style="background:${st.color}; color:white; padding:1px 5px; border-radius:999px; font-size:9px; text-transform:uppercase;">${item.severity}</span>
                        </button>
                    `;
                }).join('');
                pillsEl.innerHTML = labelPill + brgyPills;
                overlay.classList.remove("hidden");
            }
        }
    }

    renderFloodZonesOnDrawMap() {
        if (!this.floodDrawMap) return;
        if (this.floodDrawExistingLayers) {
            this.floodDrawExistingLayers.forEach(l => {
                if (this.floodDrawMap.hasLayer(l)) this.floodDrawMap.removeLayer(l);
            });
        }
        this.floodDrawExistingLayers = [];

        (this.flood_zones || []).forEach(zone => {
            if (['deleted', 'subsided', 'rejected'].includes(String(zone.status || '').toLowerCase())) return;
            const layer = this.createFloodZoneLeafletLayer(zone, this.floodDrawMap);
            if (layer) this.floodDrawExistingLayers.push(layer);
        });
    }

    renderActiveFloodZonesList() {
        this.renderBarangayFloodReportsHistory();
    }

    focusFloodZoneOnMap(id) {
        const zone = (this.flood_zones || []).find(z => z.id === id);
        if (!zone) return;
        const lat = zone.center_lat || (zone.coordinates && zone.coordinates[0] && zone.coordinates[0][0]);
        const lng = zone.center_lng || (zone.coordinates && zone.coordinates[0] && zone.coordinates[0][1]);
        if (lat && lng) {
            const mapTab = document.querySelector(".nav-btn[data-tab='map']");
            if (mapTab) mapTab.click();
            setTimeout(() => {
                if (this.map) {
                    this.map.setView([Number(lat), Number(lng)], 17);
                    const layer = this.commandFloodZoneLayerById && this.commandFloodZoneLayerById[id];
                    if (layer && typeof layer.openPopup === "function") {
                        layer.openPopup();
                    }
                }
            }, 150);
        }
    }

    async deleteFloodZone(id) {
        try {
            const res = await fetch(`/api/barangay/flood-alert/${encodeURIComponent(id)}`, {
                method: 'DELETE'
            });
            const data = await res.json();
            if (data.success) {
                this.flood_zones = (this.flood_zones || []).filter(z => z.id !== id);
                this.renderFloodZonesOnCommandMap();
                this.renderFloodZonesOnDrawMap();
                this.renderBarangayFloodReportsHistory();
                this.renderMdrrmoFloodReports();
            }
        } catch (e) {
            console.error("Failed to delete flood zone:", e);
        }
    }

    async handleSubmitFloodReport() {
        const locInput = document.getElementById("brgy-flood-location");
        const sevInput = document.getElementById("brgy-flood-severity");
        const descInput = document.getElementById("brgy-flood-desc");
        const submitBtn = document.getElementById("btn-submit-flood-report");

        const location_label = locInput ? locInput.value.trim() : "";
        const severity = sevInput ? sevInput.value : "high";
        const description = descInput ? descInput.value.trim() : "";

        if (!Array.isArray(this.currentFloodDrawCoords) || this.currentFloodDrawCoords.length < 3) {
            alert("Please draw a polygon with at least 3 points on the map to mark the actual flooded area.");
            return;
        }
        if (!description) {
            alert("Please enter a description of the flooding.");
            return;
        }

        const geojson = this.buildCurrentFloodGeoJSON();
        const photo_url = await this.readFileAsDataUrl("brgy-flood-photo");
        const token = this.getAuthToken();
        const brgyName = (this.user && this.user.barangay) ? this.user.barangay : "Buneg";

        const ogText = submitBtn ? submitBtn.innerHTML : "";
        if (submitBtn) {
            submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Submitting Flood Report...';
            submitBtn.disabled = true;
        }

        try {
            const res = await fetch("/api/barangay/flood-reports", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                },
                body: JSON.stringify({
                    barangay: brgyName,
                    trigger_event_id: this.activeHardwareEventId,
                    shape_type: "polygon",
                    coordinates: this.currentFloodDrawCoords,
                    geojson,
                    severity,
                    location_label: location_label || `Barangay ${brgyName} Flooded Area`,
                    description,
                    photo_url
                })
            });
            const data = await res.json();
            if (data.success) {
                alert(`✅ Flood Alert Sent!\n\n• Automatic nang na-notify ang mga kabarangay ng Barangay ${brgyName}.\n• Nakikita na agad sa mapa ng Citizen at MDRRMO Command Center ang binabahang lugar.`);
                if (descInput) descInput.value = "";
                const photoEl = document.getElementById("brgy-flood-photo");
                if (photoEl) photoEl.value = "";
                this.activeHardwareEventId = null;
                this.clearFloodDrawShape();
                this.closeBarangayEmergencyModal({ submitted: true });

                if (data.floodReport) {
                    const idx = (this.flood_zones || []).findIndex(z => z.id === data.floodReport.id);
                    if (idx !== -1) this.flood_zones[idx] = data.floodReport;
                    else this.flood_zones.unshift(data.floodReport);
                }
                this.renderFloodZonesOnCommandMap();
                this.renderFloodZonesOnDrawMap();
                this.loadBarangayDashboardState({ checkPendingEvent: false });
            } else {
                alert("Failed to submit flood report: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Error submitting flood report:", e);
            alert("Network error while submitting flood report.");
        } finally {
            if (submitBtn) {
                submitBtn.innerHTML = ogText || '<i class="fa-solid fa-bullhorn"></i> Submit Flood Report & Notify Kabarangay';
                submitBtn.disabled = false;
            }
        }
    }

    async handleBarangayAssist() {
        const typeInput = document.getElementById("brgy-assist-type");
        const locInput = document.getElementById("brgy-assist-location");
        const peopleInput = document.getElementById("brgy-assist-people") || document.getElementById("brgy-assist-affected-people");
        const latInput = document.getElementById("brgy-assist-lat");
        const lngInput = document.getElementById("brgy-assist-lng");
        const descInput = document.getElementById("brgy-assist-desc");
        const submitBtn = document.getElementById("btn-submit-assist-request") || document.getElementById("btn-submit-assistance-request");

        const assistance_type = typeInput ? typeInput.value : "Rescue Team";
        const location_label = locInput ? locInput.value.trim() : "";
        const affected_people = peopleInput ? peopleInput.value.trim() : "";
        const description = descInput ? descInput.value.trim() : "";

        const lat = this.assistSelectedLatLng ? this.assistSelectedLatLng.lat : (latInput && latInput.value ? Number(latInput.value) : NaN);
        const lng = this.assistSelectedLatLng ? this.assistSelectedLatLng.lng : (lngInput && lngInput.value ? Number(lngInput.value) : NaN);

        if (isNaN(lat) || isNaN(lng)) {
            alert("Please select the emergency location on the map (click anywhere on the map, search a Sitio/Purok/Landmark, or click 'Use My Current Location').");
            return;
        }
        if (!location_label || !description) {
            alert("Please enter the exact location details and description for the assistance request.");
            return;
        }

        const photo_url = await this.readFileAsDataUrl("brgy-assist-photo");
        const token = this.getAuthToken();
        const brgyName = (this.user && this.user.barangay) ? this.user.barangay : "Buneg";

        const ogText = submitBtn ? submitBtn.innerHTML : "";
        if (submitBtn) {
            submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Submitting Assistance Request...';
            submitBtn.disabled = true;
        }

        try {
            const res = await fetch("/api/barangay/assistance-requests", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                },
                body: JSON.stringify({
                    barangay: brgyName,
                    trigger_event_id: this.activeHardwareEventId,
                    assistance_type,
                    location_label,
                    affected_people,
                    description,
                    lat,
                    lng,
                    photo_url
                })
            });
            const data = await res.json();
            if (data.success) {
                alert("✅ Assistance Request submitted to MDRRMO Command Center!");
                if (descInput) descInput.value = "";
                if (peopleInput) peopleInput.value = "";
                if (locInput) locInput.value = "";
                const searchInput = document.getElementById("brgy-assist-map-search");
                if (searchInput) searchInput.value = "";
                const photoEl = document.getElementById("brgy-assist-photo");
                if (photoEl) photoEl.value = "";
                this.activeHardwareEventId = null;
                this.clearAssistMapPin();
                this.closeBarangayEmergencyModal({ submitted: true });
                this.fetchAdminIncidents();
                this.loadBarangayDashboardState({ checkPendingEvent: false });
            } else {
                alert("Failed to submit assistance request: " + (data.error || "Unknown error"));
            }
        } catch (e) {
            console.error("Error submitting assistance request:", e);
            alert("Network error while submitting assistance request.");
        } finally {
            if (submitBtn) {
                submitBtn.innerHTML = ogText || '<i class="fa-solid fa-paper-plane"></i> Submit Assistance Request';
                submitBtn.disabled = false;
            }
        }
    }

    async loadBarangayDashboardState(options = {}) {
        if (!this.user || this.user.type !== 'barangay_admin') return;
        const token = this.getAuthToken();
        if (!token) return;
        const checkPendingEvent = Boolean(options && options.checkPendingEvent);

        try {
            const res = await fetch("/api/barangay/dashboard-state", {
                headers: { "Authorization": `Bearer ${token}` }
            });
            if (!res.ok) return;
            const data = await res.json();
            if (!data.success) return;

            this.barangayDashboardData = data;
            if (Array.isArray(data.devices)) this.hardware_devices = data.devices;
            if (Array.isArray(data.button_events)) this.hardware_button_events = data.button_events;
            if (Array.isArray(data.flood_reports)) this.barangayFloodReports = data.flood_reports;
            if (Array.isArray(data.assistance_requests)) this.assistanceRequests = data.assistance_requests;
            if (Array.isArray(data.notifications)) this.barangayNotifications = data.notifications;

            this.renderBarangayHardwareStatus();
            this.renderBarangayFloodReportsHistory();
            this.renderBarangayAssistanceHistory();
            this.renderBarangayHardwareEventHistory();
            this.renderBarangayCommunityNotifications();

            // Only auto-open an offline-queued pending event on reconnect AND only if no modal is already open
            if (
                checkPendingEvent &&
                !this.isEmergencyModalOpen() &&
                data.pending_event &&
                data.pending_event.id &&
                !this.handledHardwareEventIds.has(data.pending_event.id)
            ) {
                this.handleHardwareButtonPressed(data.pending_event);
            }
        } catch (e) {
            console.error("Failed to load Barangay dashboard state:", e);
        }
    }

    renderBarangayHardwareStatus() {
        const brgyName = (this.user && this.user.barangay) || 'Buneg';
        const nameEl = document.getElementById("brgy-dash-assigned-name") || document.getElementById("brgy-info-assigned-name");
        const subEl = document.getElementById("brgy-dash-official-name") || document.getElementById("brgy-info-official-sub");
        if (nameEl) nameEl.textContent = `Barangay ${brgyName}`;
        if (subEl) subEl.textContent = `${(this.user && this.user.name) || 'Authorized Barangay Official'} • Pozorrubio`;

        const myBrgyLower = brgyName.toLowerCase();
        const dev = (this.hardware_devices || []).find(d => String(d.barangay || '').trim().toLowerCase() === myBrgyLower) || (this.hardware_devices || [])[0];
        const statusPill = document.getElementById("brgy-dash-device-status") || document.getElementById("brgy-esp32-status-pill");
        const devIdEl = document.getElementById("brgy-dash-device-id") || document.getElementById("brgy-esp32-device-id");
        const lastSeenEl = document.getElementById("brgy-dash-last-conn") || document.getElementById("brgy-esp32-last-seen");
        const lastPressEl = document.getElementById("brgy-dash-last-press") || document.getElementById("brgy-esp32-last-press");
        const lastPressStatusEl = document.getElementById("brgy-dash-total-presses") || document.getElementById("brgy-esp32-last-press-status");

        if (dev) {
            const isOnline = dev.is_online !== undefined
                ? Boolean(dev.is_online)
                : Boolean((dev.last_seen || dev.last_connection) && (Date.now() - Number(dev.last_seen || dev.last_connection) < 90000));

            if (statusPill) {
                statusPill.style.background = isOnline ? "#dcfce7" : "#fee2e2";
                statusPill.style.color = isOnline ? "#15803d" : "#dc2626";
                statusPill.innerHTML = isOnline
                    ? `<span style="width:8px; height:8px; border-radius:50%; background:currentColor;"></span> Online`
                    : `<span style="width:8px; height:8px; border-radius:50%; background:currentColor;"></span> Offline`;
            }
            if (devIdEl) devIdEl.textContent = `Device: ${dev.device_id} (GPIO ${dev.gpio_pin || 16})`;
            if (lastSeenEl) {
                const tsConn = dev.last_seen || dev.last_connection;
                lastSeenEl.textContent = tsConn
                    ? new Date(Number(tsConn)).toLocaleString()
                    : "No heartbeat yet";
            }
        }

        const events = this.hardware_button_events || [];
        const latestEvent = events[0];
        if (latestEvent) {
            if (lastPressEl) {
                lastPressEl.textContent = new Date(Number(latestEvent.created_at || latestEvent.pressed_at || latestEvent.timestamp)).toLocaleString();
            }
            if (lastPressStatusEl) {
                lastPressStatusEl.textContent = `${events.length} recorded event(s) • Latest: ${(latestEvent.status || 'delivered').toUpperCase()}`;
            }
        } else {
            if (lastPressEl) lastPressEl.textContent = "None recorded";
            if (lastPressStatusEl) lastPressStatusEl.textContent = "0 recorded events";
        }
    }

    renderBarangayFloodReportsHistory() {
        const tbody = document.getElementById("brgy-submitted-flood-tbody");
        const countBadge = document.getElementById("brgy-flood-reports-count-badge");
        if (!tbody) return;

        const myBrgy = (this.user && this.user.barangay) ? String(this.user.barangay).trim().toLowerCase() : '';
        const list = this.barangayFloodReports || (this.flood_zones || []).filter(z => !myBrgy || String(z.barangay || '').trim().toLowerCase() === myBrgy);

        if (countBadge) countBadge.textContent = String(list.length);

        if (list.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" class="text-center" style="padding: 18px; color: var(--text-muted);">No flood reports submitted yet.</td></tr>`;
            return;
        }

        tbody.innerHTML = list.map(z => {
            const timeStr = new Date(Number(z.created_at) || z.created_at || Date.now()).toLocaleString();
            const style = this.getFloodSeverityStyle(z.severity);
            const ptsCount = Array.isArray(z.coordinates) ? z.coordinates.length : 0;
            return `
                <tr>
                    <td style="font-size:11px;">${timeStr}</td>
                    <td>
                        <div style="font-weight:700; font-size:12px;">${z.location_label || `Brgy. ${z.barangay}`}</div>
                        <div style="font-size:11px; color:var(--text-secondary);">Polygon (${ptsCount} pts)</div>
                    </td>
                    <td><span style="padding:3px 8px; border-radius:999px; font-size:10px; font-weight:800; background:${style.fillColor}22; color:${style.color}; border:1px solid ${style.color}; text-transform:uppercase;">${z.severity || 'High'}</span></td>
                    <td>
                        <span class="status-pill" style="font-size:11px; font-weight:700;">${z.status || 'Active'}</span>
                        <div style="font-size:10px; color:#16a34a; font-weight:700; margin-top:2px;">Kabarangay Notified</div>
                    </td>
                    <td style="font-size:11px; font-weight:600;">${z.assigned_responder || '<span style="color:var(--text-muted);">Monitoring</span>'}</td>
                    <td>
                        <div style="display:flex; gap:6px;">
                            <button type="button" class="btn btn-secondary" style="padding:4px 8px; font-size:11px;" onclick="window.dashFocusFloodZone('${z.id}')" title="View on Command Map">
                                <i class="fa-solid fa-map-location-dot"></i>
                            </button>
                            <button type="button" class="btn btn-secondary" style="padding:4px 8px; font-size:11px; color:#dc2626;" onclick="window.dashDeleteFloodZone('${z.id}')" title="Mark Subsided">
                                <i class="fa-solid fa-trash"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    renderBarangayAssistanceHistory() {
        const tbody = document.getElementById("brgy-submitted-assist-tbody");
        const countBadge = document.getElementById("brgy-assist-reqs-count-badge");
        if (!tbody) return;

        const myBrgy = (this.user && this.user.barangay) ? String(this.user.barangay).trim().toLowerCase() : '';
        const list = (this.assistanceRequests || []).filter(r => !myBrgy || String(r.barangay || '').trim().toLowerCase() === myBrgy);

        if (countBadge) countBadge.textContent = String(list.length);

        if (list.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" class="text-center" style="padding: 18px; color: var(--text-muted);">No assistance requests submitted yet.</td></tr>`;
            return;
        }

        tbody.innerHTML = list.map(r => {
            const timeStr = new Date(Number(r.created_at) || r.created_at || Date.now()).toLocaleString();
            const linkedInc = r.incident_id ? ((this.incidents || []).find(i => String(i.id) === String(r.incident_id)) || (this.allIncidents || []).find(i => String(i.id) === String(r.incident_id))) : null;
            const reqSt = String(r.status || '').trim().toLowerCase();
            const incSt = String((linkedInc && linkedInc.status) || '').trim().toLowerCase();
            const isClosedReq = ['resolved', 'closed', 'cancelled', 'canceled', 'rejected'].includes(reqSt) || ['resolved', 'closed', 'cancelled', 'canceled'].includes(incSt);
            return `
                <tr>
                    <td style="font-size:11px;">${timeStr}</td>
                    <td><strong style="font-size:12px; color:#1d4ed8;">${r.assistance_type || 'Rescue Team'}</strong></td>
                    <td>
                        <div style="font-weight:700; font-size:12px;">${r.location_label || `Brgy. ${r.barangay}`}</div>
                        <div style="font-size:11px; color:var(--text-secondary);">Affected: ${r.affected_people || 'N/A'}</div>
                    </td>
                    <td><span class="status-pill" style="font-size:11px; font-weight:700;">${r.status || 'Pending'}</span></td>
                    <td style="font-size:11px; font-weight:600;">${r.assigned_responder || '<span style="color:var(--text-muted);">Awaiting MDRRMO</span>'}</td>
                    <td>
                        ${isClosedReq
                            ? `<span style="font-size:11px; color:var(--text-muted); font-weight:600;">${(reqSt === 'resolved' || incSt === 'resolved' || reqSt === 'closed' || incSt === 'closed') ? '<i class="fa-solid fa-check"></i> Resolved' : '<i class="fa-solid fa-ban"></i> Cancelled'}</span>`
                            : (r.incident_id ? `<button type="button" class="btn btn-primary" style="padding:5px 10px; font-size:11px; display:inline-flex; align-items:center; gap:5px; white-space:nowrap;" onclick="window.dashOpenIncidentChat('${r.incident_id}')"><i class="fa-solid fa-comments"></i> Chat MDRRMO</button>` : '<span style="font-size:11px; color:var(--text-muted);">-</span>')
                        }
                    </td>
                </tr>
            `;
        }).join('');
    }

    renderBarangayHardwareEventHistory() {
        const tbody = document.getElementById("brgy-button-events-tbody") || document.getElementById("brgy-hw-event-history-tbody");
        if (!tbody) return;

        const events = this.hardware_button_events || [];
        if (events.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" class="text-center" style="padding: 18px; color: var(--text-muted);">No button press events recorded yet.</td></tr>`;
            return;
        }

        tbody.innerHTML = events.map(ev => {
            const timeStr = new Date(Number(ev.created_at || ev.pressed_at || ev.timestamp) || Date.now()).toLocaleString();
            return `
                <tr>
                    <td style="font-size:11px;">${timeStr}</td>
                    <td style="font-size:11px; font-family:monospace;">${ev.device_id}</td>
                    <td><span class="status-pill" style="font-size:10px; font-weight:700; text-transform:uppercase;">${ev.status || 'delivered'}</span></td>
                    <td style="font-family:monospace; font-size:11px; font-weight:700;">${ev.report_id || '-'}</td>
                </tr>
            `;
        }).join('');
    }

    renderBarangayCommunityNotifications() {
        const container = document.getElementById("brgy-community-notifs-list") || document.getElementById("brgy-community-notifications-list");
        if (!container) return;

        const myBrgy = (this.user && this.user.barangay) ? String(this.user.barangay).trim().toLowerCase() : '';
        const list = (this.barangayNotifications || []).filter(n => !myBrgy || String(n.barangay || '').trim().toLowerCase() === myBrgy);

        if (list.length === 0) {
            container.innerHTML = `<div style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 18px;">No barangay-specific community notifications yet.</div>`;
            return;
        }

        container.innerHTML = list.map(n => {
            const timeStr = new Date(Number(n.created_at) || Date.now()).toLocaleString();
            const borderCol = n.severity === 'critical' ? '#dc2626' : (n.severity === 'warning' ? '#ea580c' : '#2563eb');
            return `
                <div style="padding:10px 12px; border-radius:10px; background:var(--bg-body); border:1px solid var(--border-color); border-left:4px solid ${borderCol};">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px;">
                        <strong style="font-size:12px; color:var(--text-primary);">${n.title || `Advisory for Brgy. ${n.barangay}`}</strong>
                        <span style="font-size:10px; color:var(--text-muted);">${timeStr}</span>
                    </div>
                    <div style="font-size:12px; color:var(--text-secondary); line-height:1.4;">${n.message}</div>
                    <div style="font-size:10px; color:var(--text-muted); margin-top:4px;">Sent by: ${n.sent_by || 'MDRRMO Command Center'}</div>
                </div>
            `;
        }).join('');
    }

    handleSendBroadcast() {
        const title = document.getElementById("broadcast-title").value.trim();
        const category = document.getElementById("broadcast-category").value;
        const message = document.getElementById("broadcast-message").value.trim();

        const broadcast = {
            id: "BRD-" + Math.floor(1000 + Math.random() * 9000),
            title,
            category,
            message,
            timestamp: Date.now()
        };

        // Send warning Socket emit to server (routes to all active citizens)
        this.socket.emit('broadcast-command-warning', broadcast);

        this.broadcastForm.reset();
        
        // Add locally
        this.broadcasts.unshift(broadcast);
        this.renderBroadcastArchive();
    }

    renderBroadcastArchive() {
        const container = document.getElementById("sent-broadcasts-list");
        if (!container) return;

        if (this.broadcasts.length === 0) {
            container.innerHTML = `<p class="empty-placeholder">No broadcasts issued in this session.</p>`;
            return;
        }

        const sortedBroadcasts = Array.from(this.broadcasts).sort((a, b) => b.timestamp - a.timestamp);
        const html = sortedBroadcasts.map(b => {
            const time = new Date(b.timestamp).toLocaleTimeString();
            return `
                <div class="archive-item ${b.category}">
                    <div class="archive-item-header">
                        <h4>${b.title}</h4>
                        <span>${time}</span>
                    </div>
                    <div class="archive-item-body">
                        <p>${b.message}</p>
                    </div>
                </div>
            `;
        }).join("");
        container.innerHTML = html;
    }


    async loadFeedbacks() {
        const tbody = document.getElementById("feedbacks-table-body");
        if (!tbody) return;
        
        tbody.innerHTML = '<tr><td colspan="8" class="text-center" style="padding: 24px">Loading feedbacks...</td></tr>';
        
        try {
            const res = await fetch("/api/admin/feedbacks");
            const data = await res.json();
            
            if (data.success && data.feedbacks.length > 0) {
                tbody.innerHTML = data.feedbacks.map(f => `
                    <tr>
                        <td style="font-family: monospace; color: var(--text-muted)">#${f.id}</td>
                        <td>
                            <div style="font-weight: 500">${f.user_name || 'Anonymous'}</div>
                            <div style="font-size: 12px; color: var(--text-muted)">${f.user_email || 'No email'}</div>
                        </td>
                        <td><span class="badge" style="background: var(--bg-secondary)">${f.category}</span></td>
                        <td style="font-weight: 500">${f.subject}</td>
                        <td style="max-width: 300px; white-space: normal;">${f.message}</td>
                        <td>
                            ${f.media_path ? `<img src="${f.media_path}" class="feedback-media-img" style="max-height: 50px; border-radius: 4px; border: 1px solid var(--border-color); object-fit: cover; max-width: 80px; cursor: pointer;">` : '<span style="color: var(--text-muted); font-size: 12px">None</span>'}
                        </td>
                        <td style="white-space: nowrap; color: var(--text-muted)">
                            ${new Date(f.created_at).toLocaleString()}
                        </td>
                        <td>
                            <span class="badge" style="background: ${f.status === 'pending' ? 'var(--warning)' : 'var(--success)'}; color: white">
                                ${f.status.toUpperCase()}
                            </span>
                        </td>
                    </tr>
                `).join("");
            } else {
                tbody.innerHTML = '<tr><td colspan="8" class="text-center" style="padding: 24px; color: var(--text-muted)">No feedbacks submitted yet.</td></tr>';
            }
        } catch (e) {
            console.error("Error loading feedbacks:", e);
            tbody.innerHTML = '<tr><td colspan="8" class="text-center text-danger" style="padding: 24px">Error loading feedbacks. Please try again.</td></tr>';
        }
    }

    async updateAnalytics() {
        const sourceIncidents = (this.allIncidents && this.allIncidents.length > 0) ? this.allIncidents : this.incidents;

        const counts = { 
            medical: 0, fire: 0, police: 0, barangay: 0,
            roadcrash: 0, report: 0
        };
        sourceIncidents.forEach(inc => {
            const catKey = this.normalizeCategory(inc);
            if (catKey && counts[catKey] !== undefined) counts[catKey]++;
        });

        try {
            const res = await fetch("/api/admin/stats");
            const data = await res.json();
            if (data.success && data.stats) {
                const s = data.stats;
                document.getElementById("stat-total-users").textContent = s.totalUsers || 0;
                document.getElementById("stat-active-responders").textContent = `${s.activeResponders || 0} / ${s.totalResponders || 0}`;
                document.getElementById("stat-total-sos").textContent = s.totalSOS !== undefined ? s.totalSOS : sourceIncidents.length;
                
                const active = s.activeIncidents !== undefined ? s.activeIncidents : sourceIncidents.filter(i => {
                    const st = (i.status || '').toLowerCase();
                    return !['resolved', 'cancelled', 'closed', 'draft'].includes(st);
                }).length;
                document.getElementById("stat-active-incidents").textContent = `${active} Active`;

                if (s.categoryCounts && typeof s.categoryCounts === 'object') {
                    Object.keys(counts).forEach(k => {
                        if (s.categoryCounts[k] !== undefined) {
                            counts[k] = Number(s.categoryCounts[k]) || 0;
                        }
                    });
                }
            }
        } catch (e) {
            console.warn("Analytics fetch failed:", e);
            const active = sourceIncidents.filter(i => {
                const st = (i.status || '').toLowerCase();
                return !['resolved', 'cancelled', 'closed', 'draft'].includes(st);
            }).length;
            const totalEl = document.getElementById("stat-total-sos");
            if (totalEl) totalEl.textContent = sourceIncidents.length;
            const activeEl = document.getElementById("stat-active-incidents");
            if (activeEl) activeEl.textContent = `${active} Active`;
        }

        const totalCategorized = Object.values(counts).reduce((sum, v) => sum + v, 0);
        const total = totalCategorized || 1;
        Object.keys(counts).forEach(cat => {
            const pct = totalCategorized > 0 ? Math.round((counts[cat] / total) * 100) : 0;
            const bar = document.getElementById(`bar-${cat}`);
            const lbl = document.getElementById(`val-${cat}`);
            if (bar && lbl) {
                bar.style.width = `${pct}%`;
                lbl.textContent = counts[cat];
            }
        });

        const pieContainer = document.getElementById("incidents-pie-chart");
        if (pieContainer && window.Highcharts) {
            const categoryMeta = [
                { key: 'medical', label: 'Medical', color: '#ef4444' },
                { key: 'fire', label: 'Fire', color: '#f97316' },
                { key: 'police', label: 'Police', color: '#3b82f6' },
                { key: 'barangay', label: 'Barangay', color: '#10b981' },
                { key: 'roadcrash', label: 'Road Crash', color: '#8b5cf6' },
                { key: 'report', label: 'Report', color: '#64748b' }
            ];
            const hasData = Object.values(counts).some(v => v > 0);
            
            let chartData = [];
            if (hasData) {
                chartData = categoryMeta.map(meta => ({
                    name: meta.label,
                    y: counts[meta.key] || 0,
                    color: meta.color
                }));
            } else {
                chartData = categoryMeta.map(meta => ({
                    name: meta.label,
                    y: 0,
                    color: meta.color
                }));
            }

            if (this.pieChartInstance) {
                this.pieChartInstance.update({
                    tooltip: { enabled: hasData },
                    plotOptions: {
                        pie: {
                            dataLabels: { enabled: hasData }
                        }
                    },
                    series: [{ data: chartData }]
                }, true, true);
            } else {
                this.pieChartInstance = Highcharts.chart('incidents-pie-chart', {
                    chart: {
                        type: 'pie',
                        backgroundColor: 'transparent',
                        options3d: {
                            enabled: true,
                            alpha: 45,
                            beta: 0
                        }
                    },
                    title: {
                        text: 'Incident Reports by Category',
                        style: { color: '#1e293b', fontWeight: 'bold' }
                    },
                    subtitle: {
                        text: 'Distribution of reported incidents',
                        style: { color: '#64748b' }
                    },
                    accessibility: {
                        point: { valueSuffix: '%' }
                    },
                    tooltip: {
                        enabled: hasData,
                        pointFormat: '{series.name}: <b>{point.percentage:.1f}%</b> ({point.y})',
                        hideDelay: 100
                    },
                    plotOptions: {
                        pie: {
                            allowPointSelect: true,
                            cursor: 'pointer',
                            depth: 35,
                            dataLabels: {
                                enabled: hasData,
                                formatter: function() {
                                    if (!this.y || this.y <= 0) return null;
                                    return '<b>' + this.point.name + '</b><br>' + Highcharts.numberFormat(this.percentage, 1) + ' %';
                                },
                                style: { color: '#1e293b', textOutline: 'none', fontWeight: '600' }
                            },
                            showInLegend: true,
                            point: {
                                events: {
                                    mouseOver: function() {
                                        if (this.y > 0) this.slice(true, false, true);
                                    },
                                    mouseOut: function() {
                                        if (this.y > 0) this.slice(false, false, true);
                                    }
                                }
                            }
                        }
                    },
                    legend: {
                        itemStyle: { color: '#64748b', fontWeight: 'normal' }
                    },
                    series: [{
                        name: 'Incidents',
                        colorByPoint: true,
                        data: chartData
                    }],
                    responsive: {
                        rules: [{
                            condition: {
                                maxWidth: 500
                            },
                            chartOptions: {
                                legend: {
                                    layout: 'horizontal',
                                    align: 'center',
                                    verticalAlign: 'bottom'
                                },
                                plotOptions: {
                                    pie: {
                                        dataLabels: {
                                            distance: -15,
                                            style: { fontSize: '10px' }
                                        }
                                    }
                                }
                            }
                        }, {
                            condition: {
                                minWidth: 501
                            },
                            chartOptions: {
                                legend: {
                                    layout: 'vertical',
                                    align: 'right',
                                    verticalAlign: 'middle'
                                }
                            }
                        }]
                    }
                });
            }
        }
    }

    /* Web Audio synthesizers */
    playAlertSound() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const tone = (f, d, start) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(f, ctx.currentTime + start);
                gain.gain.setValueAtTime(0.0, ctx.currentTime + start);
                gain.gain.linearRampToValueAtTime(0.12, ctx.currentTime + start + 0.05);
                gain.gain.linearRampToValueAtTime(0.0, ctx.currentTime + start + d);
                
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(ctx.currentTime + start);
                osc.stop(ctx.currentTime + start + d);
            };
            tone(880, 0.2, 0);
            tone(1100, 0.2, 0.15);
        } catch (e) {}
    }

    playSuccessChime() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const tone = (f, d, start) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(f, ctx.currentTime + start);
                gain.gain.setValueAtTime(0.0, ctx.currentTime + start);
                gain.gain.linearRampToValueAtTime(0.1, ctx.currentTime + start + 0.05);
                gain.gain.linearRampToValueAtTime(0.0, ctx.currentTime + start + d);
                
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(ctx.currentTime + start);
                osc.stop(ctx.currentTime + start + d);
            };
            tone(523.25, 0.3, 0);
            tone(659.25, 0.3, 0.1);
            tone(783.99, 0.4, 0.2);
        } catch (e) {}
    }

    handleCallStatusUpdate(data) {
        const box = document.getElementById("incoming-call-box");
        const title = document.getElementById("incoming-call-title");
        const reporter = document.getElementById("incoming-call-reporter");
        const sub = document.getElementById("incoming-call-subtitle");
        const timer = document.getElementById("dash-call-timer");
        const acceptBtn = document.getElementById("btn-accept-dash-call");
        const declineBtn = document.getElementById("btn-decline-dash-call");

        if (data.status === 'ringing') {
            this.activeCallData = data;
            this.playAlertSound();
            title.textContent = data.type === 'video' ? 'Incoming Video Call' : 'Incoming Voice Call';
            reporter.textContent = `${data.reporter} (${data.phone})`;
            sub.textContent = 'Pozorrubio Emergency Link...';
            sub.className = "status-connecting";
            timer.classList.add("hidden");
            acceptBtn.classList.remove("hidden");
            declineBtn.innerHTML = '<i class="fa-solid fa-phone-slash"></i> Decline';
            box.classList.remove("hidden");
        } else if (data.status === 'connected') {
            sub.textContent = 'Connected (Secure Line)';
            sub.className = "status-connected";
            timer.classList.remove("hidden");
            acceptBtn.classList.add("hidden");
            declineBtn.innerHTML = '<i class="fa-solid fa-phone-slash"></i> Hang Up';

            // Start timer counting
            this.callDuration = 0;
            timer.textContent = "00:00";
            clearInterval(this.dashboardCallInterval);
            this.dashboardCallInterval = setInterval(() => {
                this.callDuration++;
                const mins = String(Math.floor(this.callDuration / 60)).padStart(2, '0');
                const secs = String(this.callDuration % 60).padStart(2, '0');
                timer.textContent = `${mins}:${secs}`;
            }, 1000);
        } else if (data.status === 'ended') {
            box.classList.add("hidden");
            clearInterval(this.dashboardCallInterval);
            this.activeCallData = null;
        }
    }

    acceptCall() {
        if (!this.activeCallData) return;
        this.playSuccessChime();
        this.socket.emit('citizen-call-status-change', {
            ...this.activeCallData,
            status: 'connected'
        });
    }

    declineCall() {
        if (!this.activeCallData) return;
        this.socket.emit('citizen-call-status-change', {
            ...this.activeCallData,
            status: 'ended'
        });
        document.getElementById("incoming-call-box").classList.add("hidden");
        clearInterval(this.dashboardCallInterval);
        this.activeCallData = null;
    }

    handleNewCheckin(data) {
        if (!this.map) return;

        this.playSuccessChime();

        // Plot green check-in marker on the map
        const checkinIcon = L.divIcon({
            className: 'checkin-gps-marker',
            html: '<div style="background-color:#10b981; border:2px solid #fff; border-radius:50%; width:16px; height:16px; box-shadow:0 0 8px rgba(16,185,129,0.8);"></div>',
            iconSize: [16, 16]
        });

        const time = new Date(data.timestamp).toLocaleTimeString();
        L.marker([data.lat, data.lng], { icon: checkinIcon })
            .bindPopup(`<b>Check-in Alert</b><br>${data.name}<br>Time: ${time}`)
            .addTo(this.map)
            .openPopup();

        // Append line to latency/activities terminal log
        const container = document.getElementById("latency-terminal-log");
        if (container) {
            const empty = container.querySelector(".empty-placeholder");
            if (empty) empty.remove();

            const line = document.createElement("div");
            line.className = "terminal-line term-low";
            line.innerHTML = `
                <span>[${time}] Check-in Signal: ${data.name}</span>
                <span>Active GPS: ${data.lat.toFixed(4)}, ${data.lng.toFixed(4)}</span>
            `;
            container.prepend(line);
        }
    }
    setMapType(type) {
        let newUrl = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
        if (type === "satellite") {
            newUrl = 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}';
        } else if (type === "terrain") {
            newUrl = 'https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}';
        }
        this.mapTileLayer.setUrl(newUrl);
        localStorage.setItem("alerto_admin_map_type", type);
    }

    setupMapControls(savedType) {
        const btnLayers = document.getElementById("btn-map-layers");
        const panelMapType = document.getElementById("panel-map-type");
        const typeOptions = document.querySelectorAll(".map-type-option");

        // Sync UI with saved type
        if (savedType) {
            typeOptions.forEach(o => {
                if (o.getAttribute("data-type") === savedType) {
                    o.classList.add("active");
                } else {
                    o.classList.remove("active");
                }
            });
        }

        if (btnLayers && panelMapType) {
            btnLayers.addEventListener("click", (e) => {
                e.stopPropagation();
                panelMapType.classList.toggle("hidden");
            });

            document.addEventListener("click", (e) => {
                if (!panelMapType.contains(e.target) && e.target !== btnLayers) {
                    panelMapType.classList.add("hidden");
                }
            });
        }

        typeOptions.forEach(opt => {
            opt.addEventListener("click", () => {
                typeOptions.forEach(o => o.classList.remove("active"));
                opt.classList.add("active");
                
                const type = opt.getAttribute("data-type");
                this.setMapType(type);
                panelMapType.classList.add("hidden");
            });
        });
    }

    // ID Verifications Management
    async updatePendingIdCount() {
        const token = this.getAuthToken();
        const badge = document.getElementById("badge-pending-id-count");
        if (!token || !badge) return;

        try {
            const res = await fetch("/api/admin/id-verifications?status=Pending", {
                headers: { "Authorization": `Bearer ${token}` }
            });
            const data = await res.json();
            if (data.success && Array.isArray(data.verifications)) {
                const count = data.verifications.length;
                if (count > 0) {
                    badge.textContent = count > 99 ? '99+' : count;
                    badge.style.display = 'inline-block';
                } else {
                    badge.style.display = 'none';
                }
            }
        } catch (e) {
            console.error("Failed to update pending ID count:", e);
        }
    }

    async loadIdVerifications() {
        const tbody = document.getElementById("id-verifications-table-body");
        const filterSelect = document.getElementById("id-verif-status-filter");
        const token = this.getAuthToken();

        if (!tbody || !token) return;

        const statusFilter = filterSelect ? filterSelect.value : "Pending";
        tbody.innerHTML = `
            <tr>
                <td colspan="7" class="text-center" style="padding: 24px; color: var(--text-muted);">
                    <i class="fa-solid fa-spinner fa-spin" style="margin-right: 8px;"></i> Loading verification requests...
                </td>
            </tr>
        `;

        try {
            const queryParam = statusFilter && statusFilter !== "ALL" ? `?status=${encodeURIComponent(statusFilter)}` : "";
            const res = await fetch(`/api/admin/id-verifications${queryParam}`, {
                headers: { "Authorization": `Bearer ${token}` }
            });
            const data = await res.json();

            if (!data.success) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="7" class="text-center" style="padding: 24px; color: var(--danger);">
                            ${data.error || "Failed to load ID verifications."}
                        </td>
                    </tr>
                `;
                return;
            }

            this.idVerifications = data.verifications || [];

            if (this.idVerifications.length === 0) {
                const label = statusFilter === "ALL" ? "records" : `${statusFilter.toLowerCase()} submissions`;
                tbody.innerHTML = `
                    <tr>
                        <td colspan="7" class="text-center" style="padding: 32px; color: var(--text-muted);">
                            <i class="fa-solid fa-id-card" style="font-size: 28px; display: block; margin-bottom: 8px; opacity: 0.5;"></i>
                            No ${label} found.
                        </td>
                    </tr>
                `;
                return;
            }

            tbody.innerHTML = this.idVerifications.map(item => {
                const dateStr = item.submitted_at 
                    ? new Date(Number(item.submitted_at)).toLocaleString() 
                    : "Unknown";

                let statusPill = "";
                const normStatus = (item.status || "Pending").toLowerCase();
                if (normStatus === "approved") {
                    statusPill = `<span class="status-pill active" style="background:#dcfce7; color:#15803d; border-color:#bbf7d0;"><i class="fa-solid fa-circle-check"></i> Approved</span>`;
                } else if (normStatus === "rejected") {
                    statusPill = `<span class="status-pill" style="background:#fee2e2; color:#b91c1c; border-color:#fca5a5;"><i class="fa-solid fa-circle-xmark"></i> Rejected</span>`;
                } else {
                    statusPill = `<span class="status-pill warning" style="background:#fef3c7; color:#b45309; border-color:#fde68a;"><i class="fa-solid fa-clock"></i> Pending Review</span>`;
                }

                const userName = item.user_name || "Unknown Citizen";
                const phone = item.user_phone || "No phone";
                const email = item.user_email || "";
                const brgy = item.user_barangay ? `Brgy. ${item.user_barangay}` : "Not set";
                const idType = item.id_type || "Government ID";
                const userId = item.user_id;

                return `
                    <tr>
                        <td>
                            <strong style="color: var(--text-primary); display: block;">${userName}</strong>
                            <small style="color: var(--text-muted);">User ID #${userId}</small>
                        </td>
                        <td>
                            <div style="font-size: 13px;">${phone}</div>
                            ${email ? `<div style="font-size: 11px; color: var(--text-muted);">${email}</div>` : ""}
                        </td>
                        <td><span style="display: inline-block; padding: 2px 8px; background: rgba(0,0,0,0.05); border-radius: 4px; font-size: 12px;">${brgy}</span></td>
                        <td><span style="font-weight: 600; color: var(--text-primary); font-size: 12px;">${idType}</span></td>
                        <td style="font-size: 12px; color: var(--text-muted);">${dateStr}</td>
                        <td>${statusPill}</td>
                        <td style="text-align: center;">
                            <div style="display: flex; gap: 6px; justify-content: center; align-items: center; flex-wrap: wrap;">
                                <button class="btn btn-secondary btn-sm" onclick="dashOpenIdReview(${userId})" style="font-size: 11px; padding: 5px 10px; display: inline-flex; align-items: center; gap: 4px;">
                                    <i class="fa-solid fa-eye"></i> Review
                                </button>
                                ${normStatus === 'pending' ? `
                                    <button class="btn btn-sm" onclick="dashQuickApproveId(${userId})" style="font-size: 11px; padding: 5px 8px; background: #16a34a; color: white; border: none; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;" title="Approve ID">
                                        <i class="fa-solid fa-check"></i>
                                    </button>
                                    <button class="btn btn-sm" onclick="dashQuickRejectId(${userId})" style="font-size: 11px; padding: 5px 8px; background: #dc2626; color: white; border: none; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;" title="Reject ID">
                                        <i class="fa-solid fa-xmark"></i>
                                    </button>
                                ` : ''}
                            </div>
                        </td>
                    </tr>
                `;
            }).join("");

        } catch (e) {
            console.error("Failed to load ID verifications:", e);
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" class="text-center" style="padding: 24px; color: var(--danger);">
                        Error loading ID verifications. Check network or server connection.
                    </td>
                </tr>
            `;
        }
    }

    openIdReviewModal(userId) {
        const item = (this.idVerifications || []).find(v => Number(v.user_id) === Number(userId));
        if (!item) {
            alert("ID verification record not found.");
            return;
        }

        const modal = document.getElementById("modal-id-review");
        const infoContainer = document.getElementById("id-review-user-info");
        const photosGrid = document.getElementById("id-photos-grid");
        const rejectContainer = document.getElementById("id-rejection-reason-container");
        const rejectInput = document.getElementById("id-rejection-reason-input");
        const actionsContainer = document.getElementById("id-review-actions");
        const token = this.getAuthToken() || "";

        if (!modal || !infoContainer || !photosGrid || !actionsContainer) return;

        if (rejectContainer) rejectContainer.classList.add("hidden");
        if (rejectInput) rejectInput.value = item.rejection_reason || "";

        const dateStr = item.submitted_at ? new Date(Number(item.submitted_at)).toLocaleString() : "Unknown";
        const reviewedDateStr = item.reviewed_at ? new Date(Number(item.reviewed_at)).toLocaleString() : null;

        infoContainer.innerHTML = `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; font-size: 13px;">
                <div>
                    <span style="color: var(--text-muted); display: block; font-size: 11px; text-transform: uppercase;">Citizen Name</span>
                    <strong style="color: var(--text-primary); font-size: 15px;">${item.user_name || "Unknown"}</strong>
                    <div style="color: var(--text-muted); font-size: 12px;">User ID #${item.user_id}</div>
                </div>
                <div>
                    <span style="color: var(--text-muted); display: block; font-size: 11px; text-transform: uppercase;">Contact Info</span>
                    <div style="font-weight: 600; color: var(--text-primary);">${item.user_phone || "No phone"}</div>
                    <div style="color: var(--text-muted); font-size: 12px;">${item.user_email || "No email"}</div>
                </div>
                <div>
                    <span style="color: var(--text-muted); display: block; font-size: 11px; text-transform: uppercase;">Location & ID Type</span>
                    <div style="font-weight: 600; color: var(--text-primary);">${item.user_barangay ? 'Brgy. ' + item.user_barangay : 'Not set'}</div>
                    <div style="color: #ea580c; font-weight: 600; font-size: 12px;">${item.id_type || 'Government ID'}</div>
                </div>
                <div>
                    <span style="color: var(--text-muted); display: block; font-size: 11px; text-transform: uppercase;">Current Status</span>
                    <div style="margin-top: 4px;">
                        <span class="status-pill ${item.status === 'Approved' ? 'active' : (item.status === 'Rejected' ? '' : 'warning')}" style="padding: 3px 10px; font-size: 12px;">
                            ${item.status || 'Pending'}
                        </span>
                    </div>
                    <div style="color: var(--text-muted); font-size: 11px; margin-top: 4px;">Submitted: ${dateStr}</div>
                    ${reviewedDateStr ? `<div style="color: var(--text-muted); font-size: 11px;">Reviewed: ${reviewedDateStr}</div>` : ''}
                </div>
            </div>
            ${item.status === 'Rejected' && item.rejection_reason ? `
                <div style="margin-top: 12px; padding: 10px 14px; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; font-size: 13px; color: #b91c1c;">
                    <strong>Previous Rejection Reason:</strong> ${item.rejection_reason}
                </div>
            ` : ''}
        `;

        const authSuffix = token ? `?token=${encodeURIComponent(token)}` : '';
        const frontSrc = item.front_image_path ? `${item.front_image_path}${authSuffix}` : '';
        const backSrc = item.back_image_path ? `${item.back_image_path}${authSuffix}` : '';

        photosGrid.innerHTML = `
            <div style="border: 1px solid var(--border-color); border-radius: 10px; padding: 12px; background: var(--bg-card); text-align: center;">
                <div style="font-weight: 700; font-size: 13px; margin-bottom: 8px; color: var(--text-primary); display: flex; align-items: center; justify-content: center; gap: 6px;">
                    <i class="fa-solid fa-address-card"></i> Front Side
                </div>
                ${frontSrc ? `
                    <div style="position: relative; overflow: hidden; border-radius: 8px; background: #0f172a; min-height: 220px; display: flex; align-items: center; justify-content: center;">
                        <img src="${frontSrc}" alt="Front ID" class="id-doc-preview-img" style="max-height: 240px; width: 100%; object-fit: contain; cursor: zoom-in; display: block;" onerror="this.onerror=null; this.src='/assets/placeholder-id.png';" />
                    </div>
                    <div style="margin-top: 8px;">
                        <a href="${frontSrc}" target="_blank" rel="noopener noreferrer" style="font-size: 12px; color: #2563eb; text-decoration: none;">
                            <i class="fa-solid fa-arrow-up-right-from-square"></i> Open in new tab
                        </a>
                    </div>
                ` : `<div style="padding: 40px; color: var(--text-muted);">No front photo provided</div>`}
            </div>

            <div style="border: 1px solid var(--border-color); border-radius: 10px; padding: 12px; background: var(--bg-card); text-align: center;">
                <div style="font-weight: 700; font-size: 13px; margin-bottom: 8px; color: var(--text-primary); display: flex; align-items: center; justify-content: center; gap: 6px;">
                    <i class="fa-solid fa-address-card"></i> Back Side
                </div>
                ${backSrc ? `
                    <div style="position: relative; overflow: hidden; border-radius: 8px; background: #0f172a; min-height: 220px; display: flex; align-items: center; justify-content: center;">
                        <img src="${backSrc}" alt="Back ID" class="id-doc-preview-img" style="max-height: 240px; width: 100%; object-fit: contain; cursor: zoom-in; display: block;" onerror="this.onerror=null; this.src='/assets/placeholder-id.png';" />
                    </div>
                    <div style="margin-top: 8px;">
                        <a href="${backSrc}" target="_blank" rel="noopener noreferrer" style="font-size: 12px; color: #2563eb; text-decoration: none;">
                            <i class="fa-solid fa-arrow-up-right-from-square"></i> Open in new tab
                        </a>
                    </div>
                ` : `<div style="padding: 40px; color: var(--text-muted);">No back photo provided</div>`}
            </div>
        `;

        actionsContainer.innerHTML = `
            <button class="btn btn-secondary" type="button" onclick="document.getElementById('modal-id-review').classList.add('hidden')">
                Close
            </button>
            <div style="display: flex; gap: 10px;">
                <button class="btn btn-danger" type="button" id="btn-modal-reject-id" style="background: #dc2626; color: white; border: none; padding: 9px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; display: flex; align-items: center; gap: 6px;">
                    <i class="fa-solid fa-circle-xmark"></i> Reject ID
                </button>
                <button class="btn btn-primary" type="button" id="btn-modal-approve-id" style="background: #16a34a; color: white; border: none; padding: 9px 20px; border-radius: 8px; font-weight: 600; cursor: pointer; display: flex; align-items: center; gap: 6px;">
                    <i class="fa-solid fa-circle-check"></i> Approve & Verify ID
                </button>
            </div>
        `;

        document.getElementById("btn-modal-approve-id").addEventListener("click", () => {
            if (confirm(`Are you sure you want to approve and verify the ID of ${item.user_name || 'this citizen'}? They will be granted full access to the emergency network.`)) {
                this.submitIdReview(userId, 'approve');
            }
        });

        document.getElementById("btn-modal-reject-id").addEventListener("click", () => {
            if (rejectContainer.classList.contains("hidden")) {
                rejectContainer.classList.remove("hidden");
                rejectInput.focus();
                return;
            }
            const reason = rejectInput.value.trim();
            if (!reason) {
                alert("Please provide a reason for rejecting this ID so the citizen knows what to correct.");
                rejectInput.focus();
                return;
            }
            if (confirm(`Reject ID verification for ${item.user_name || 'this citizen'} with reason:\n"${reason}"?`)) {
                this.submitIdReview(userId, 'reject', reason);
            }
        });

        modal.classList.remove("hidden");
    }

    async submitIdReview(userId, action, reason) {
        const token = this.getAuthToken();
        if (!token) {
            alert("Session expired. Please log in again.");
            return;
        }

        const endpoint = action === 'approve'
            ? `/api/admin/id-verifications/${userId}/approve`
            : `/api/admin/id-verifications/${userId}/reject`;

        const bodyData = action === 'reject' ? { rejectionReason: reason || "ID document rejected." } : {};

        try {
            const res = await fetch(endpoint, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                },
                body: JSON.stringify(bodyData)
            });
            const data = await res.json();

            if (data.success) {
                const modal = document.getElementById("modal-id-review");
                if (modal) modal.classList.add("hidden");
                await this.updatePendingIdCount();
                await this.loadIdVerifications();
            } else {
                alert(data.error || `Failed to ${action} ID verification.`);
            }
        } catch (e) {
            console.error(`Error submitting ID review (${action}):`, e);
            alert(`Network error while trying to ${action} ID.`);
        }
    }

    promptRejectId(userId) {
        this.openIdReviewModal(userId);
        const rejectContainer = document.getElementById("id-rejection-reason-container");
        const rejectInput = document.getElementById("id-rejection-reason-input");
        if (rejectContainer && rejectInput) {
            rejectContainer.classList.remove("hidden");
            rejectInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
            rejectInput.focus();
        }
    }

    // Weather Status Control Implementation
    async loadWeatherStatus() {
        try {
            const res = await fetch("/api/weather-status");
            const data = await res.json();
            if (data.success && data.weather) {
                this.updateWeatherUI(data.weather);
            }
        } catch (e) {
            console.error("Failed to load weather status:", e);
        }
    }

    updateWeatherUI(weather) {
        if (!weather) return;
        this.currentWeather = weather;

        const status = (weather.status || 'NORMAL').toUpperCase();
        const title = weather.title || (status + " WEATHER");
        const message = weather.message || "";
        const updatedByName = weather.updated_by_name || "MDRRMO Command Center";
        const dateStr = weather.updated_at ? new Date(Number(weather.updated_at)).toLocaleString() : "--:--:--";

        // 1. Update Header Badge
        const headerBadge = document.getElementById("header-weather-badge");
        const headerIcon = document.getElementById("header-weather-icon");
        const headerText = document.getElementById("header-weather-text");
        if (headerText && headerIcon) {
            headerText.textContent = `WEATHER: ${status}`;
            if (status === 'NORMAL') {
                headerIcon.className = "fa-solid fa-sun";
                headerIcon.style.color = "#f59e0b";
                if (headerBadge) {
                    headerBadge.style.borderColor = "#cbd5e1";
                    headerBadge.style.background = "var(--bg-card)";
                    headerBadge.style.color = "var(--text-primary)";
                }
            } else if (status === 'WARNING') {
                headerIcon.className = "fa-solid fa-cloud-bolt";
                headerIcon.style.color = "#3b82f6";
                if (headerBadge) {
                    headerBadge.style.borderColor = "#93c5fd";
                    headerBadge.style.background = "#eff6ff";
                    headerBadge.style.color = "#1d4ed8";
                }
            } else if (status === 'EXTREME') {
                headerIcon.className = "fa-solid fa-triangle-exclamation";
                headerIcon.style.color = "#ef4444";
                if (headerBadge) {
                    headerBadge.style.borderColor = "#fca5a5";
                    headerBadge.style.background = "#fef2f2";
                    headerBadge.style.color = "#dc2626";
                }
            }
        }

        // 2. Update Sidebar Nav Badge
        const navBadge = document.getElementById("badge-weather-nav-status");
        if (navBadge) {
            navBadge.textContent = status;
            if (status === 'NORMAL') {
                navBadge.style.background = "#16a34a";
            } else if (status === 'WARNING') {
                navBadge.style.background = "#2563eb";
            } else if (status === 'EXTREME') {
                navBadge.style.background = "#dc2626";
            }
        }

        // 3. Update Hero Card
        const heroTitle = document.getElementById("weather-hero-title");
        const heroMsg = document.getElementById("weather-hero-message");
        const heroTime = document.getElementById("weather-hero-time");
        const heroAdmin = document.getElementById("weather-hero-admin");
        const heroIconBox = document.getElementById("weather-hero-icon-box");
        const heroCard = document.getElementById("weather-hero-card");

        if (heroTitle) heroTitle.textContent = title;
        if (heroMsg) heroMsg.textContent = message;
        if (heroTime) heroTime.textContent = dateStr;
        if (heroAdmin) heroAdmin.textContent = updatedByName;

        if (heroCard && heroIconBox) {
            if (status === 'NORMAL') {
                heroCard.style.borderColor = "#22c55e";
                heroIconBox.innerHTML = '<i class="fa-solid fa-sun" style="color: #f59e0b;"></i>';
                heroIconBox.style.background = "#fef3c7";
                if (heroMsg) heroMsg.style.borderLeftColor = "#16a34a";
            } else if (status === 'WARNING') {
                heroCard.style.borderColor = "#2563eb";
                heroIconBox.innerHTML = '<i class="fa-solid fa-cloud-bolt" style="color: #1d4ed8;"></i>';
                heroIconBox.style.background = "#dbeafe";
                if (heroMsg) heroMsg.style.borderLeftColor = "#1d4ed8";
            } else if (status === 'EXTREME') {
                heroCard.style.borderColor = "#dc2626";
                heroIconBox.innerHTML = '<i class="fa-solid fa-triangle-exclamation" style="color: #dc2626;"></i>';
                heroIconBox.style.background = "#fee2e2";
                if (heroMsg) heroMsg.style.borderLeftColor = "#dc2626";
            }
        }

        // 4. Update the 3 Push Buttons Active States
        const btnNormal = document.getElementById("btn-weather-normal");
        const btnWarning = document.getElementById("btn-weather-warning");
        const btnExtreme = document.getElementById("btn-weather-extreme");

        const badgeNormal = document.getElementById("badge-btn-normal");
        const badgeWarning = document.getElementById("badge-btn-warning");
        const badgeExtreme = document.getElementById("badge-btn-extreme");

        if (btnNormal && btnWarning && btnExtreme) {
            // Reset active styles
            btnNormal.style.outline = "none";
            btnNormal.style.boxShadow = "0 4px 15px rgba(0,0,0,0.06)";
            if (badgeNormal) badgeNormal.classList.add("hidden");

            btnWarning.style.outline = "none";
            btnWarning.style.boxShadow = "0 4px 15px rgba(29, 78, 216, 0.25)";
            if (badgeWarning) badgeWarning.classList.add("hidden");

            btnExtreme.style.outline = "none";
            btnExtreme.style.boxShadow = "0 4px 15px rgba(220, 38, 38, 0.3)";
            if (badgeExtreme) badgeExtreme.classList.add("hidden");

            if (status === 'NORMAL') {
                btnNormal.style.outline = "4px solid #16a34a";
                btnNormal.style.boxShadow = "0 0 25px rgba(22, 163, 74, 0.45)";
                if (badgeNormal) badgeNormal.classList.remove("hidden");
            } else if (status === 'WARNING') {
                btnWarning.style.outline = "4px solid #facc15";
                btnWarning.style.boxShadow = "0 0 25px rgba(37, 99, 235, 0.6)";
                if (badgeWarning) badgeWarning.classList.remove("hidden");
            } else if (status === 'EXTREME') {
                btnExtreme.style.outline = "4px solid #facc15";
                btnExtreme.style.boxShadow = "0 0 30px rgba(220, 38, 38, 0.7)";
                if (badgeExtreme) badgeExtreme.classList.remove("hidden");
            }
        }
    }

    promptWeatherChange(targetStatus) {
        if (this.user.type !== 'mdrrmo_admin' && this.user.type !== 'authority') {
            alert("Permission Denied: Only authorized MDRRMO Command Center administrators can change the town weather status.");
            return;
        }

        const modal = document.getElementById("modal-weather-confirm");
        const prevCard = document.getElementById("weather-confirm-preview-card");
        const iconBox = document.getElementById("weather-confirm-icon-box");
        const titleEl = document.getElementById("weather-confirm-title");
        const msgEl = document.getElementById("weather-confirm-message");
        const submitBtn = document.getElementById("btn-weather-confirm-submit");

        if (!modal || !prevCard || !submitBtn) return;

        let title = "NORMAL WEATHER";
        let message = "Current weather conditions are normal. Continue monitoring official announcements.";
        let iconHtml = '<i class="fa-solid fa-sun" style="color: #d97706;"></i>';
        let cardBg = "#ffffff";
        let cardBorder = "#16a34a";
        let textColor = "#0f172a";
        let btnBg = "#16a34a";

        if (targetStatus === 'WARNING') {
            title = "WEATHER WARNING";
            message = "Weather warning is currently in effect in Pozorrubio. Please stay alert and take necessary precautions.";
            iconHtml = '<i class="fa-solid fa-cloud-bolt" style="color: #ffffff;"></i>';
            cardBg = "#1d4ed8";
            cardBorder = "#1e40af";
            textColor = "#ffffff";
            btnBg = "#1d4ed8";
        } else if (targetStatus === 'EXTREME') {
            title = "EXTREME WEATHER WARNING";
            message = "Extreme weather warning is currently in effect in Pozorrubio. Stay safe and follow official instructions from the MDRRMO.";
            iconHtml = '<i class="fa-solid fa-triangle-exclamation" style="color: #ffffff;"></i>';
            cardBg = "#dc2626";
            cardBorder = "#991b1b";
            textColor = "#ffffff";
            btnBg = "#dc2626";
        }

        prevCard.style.background = cardBg;
        prevCard.style.borderColor = cardBorder;
        prevCard.style.color = textColor;
        iconBox.innerHTML = iconHtml;
        iconBox.style.background = targetStatus === 'NORMAL' ? '#fef3c7' : 'rgba(255,255,255,0.2)';
        titleEl.textContent = title;
        msgEl.textContent = message;
        submitBtn.style.background = btnBg;

        // Clone/rebind submit listener to avoid duplicate clicks
        const newSubmitBtn = submitBtn.cloneNode(true);
        submitBtn.parentNode.replaceChild(newSubmitBtn, submitBtn);

        newSubmitBtn.addEventListener("click", () => {
            this.submitWeatherChange(targetStatus);
        });

        modal.classList.remove("hidden");
    }

    async submitWeatherChange(targetStatus) {
        const modal = document.getElementById("modal-weather-confirm");
        const token = this.getAuthToken();
        const alertBox = document.getElementById("weather-alert-box");
        const alertMsg = document.getElementById("weather-alert-msg");
        const alertIcon = document.getElementById("weather-alert-icon");

        if (modal) modal.classList.add("hidden");

        if (!token) {
            alert("Session expired. Please sign in again.");
            return;
        }

        try {
            const res = await fetch("/api/admin/weather-status", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                },
                body: JSON.stringify({ status: targetStatus })
            });

            const data = await res.json();

            if (data.success && data.weather) {
                this.updateWeatherUI(data.weather);
                this.loadWeatherHistory();

                if (alertBox && alertMsg && alertIcon) {
                    alertBox.className = "";
                    alertBox.style.background = "#dcfce7";
                    alertBox.style.color = "#15803d";
                    alertBox.style.border = "1px solid #bbf7d0";
                    alertIcon.className = "fa-solid fa-circle-check";
                    alertMsg.textContent = `Success: Municipal weather status changed to "${data.weather.title}". All citizen dashboards updated in real time.`;
                    alertBox.classList.remove("hidden");
                    setTimeout(() => { if (alertBox) alertBox.classList.add("hidden"); }, 8000);
                }
            } else {
                if (alertBox && alertMsg && alertIcon) {
                    alertBox.className = "";
                    alertBox.style.background = "#fee2e2";
                    alertBox.style.color = "#b91c1c";
                    alertBox.style.border = "1px solid #fecaca";
                    alertIcon.className = "fa-solid fa-triangle-exclamation";
                    alertMsg.textContent = data.error || "Failed to update weather status.";
                    alertBox.classList.remove("hidden");
                }
            }
        } catch (e) {
            console.error("Error submitting weather status change:", e);
            alert("Network error: Could not reach server to change weather status.");
        }
    }

    async loadWeatherHistory() {
        const tbody = document.getElementById("weather-history-table-body");
        const token = this.getAuthToken();
        if (!tbody) return;

        try {
            const res = await fetch("/api/admin/weather-status/history", {
                headers: { "Authorization": `Bearer ${token}` }
            });
            const data = await res.json();

            if (data.success && Array.isArray(data.history)) {
                if (data.history.length === 0) {
                    tbody.innerHTML = `
                        <tr>
                            <td colspan="4" class="text-center" style="padding: 24px; color: var(--text-muted);">
                                No weather status changes recorded yet.
                            </td>
                        </tr>
                    `;
                    return;
                }

                tbody.innerHTML = data.history.map(item => {
                    const dateStr = item.created_at ? new Date(Number(item.created_at)).toLocaleString() : "Unknown";
                    const statusBadge = item.status === 'NORMAL'
                        ? `<span class="status-pill active" style="background:#dcfce7; color:#15803d; border-color:#bbf7d0; font-size:11px;">NORMAL</span>`
                        : (item.status === 'WARNING'
                            ? `<span class="status-pill warning" style="background:#dbeafe; color:#1d4ed8; border-color:#bfdbfe; font-size:11px;">WARNING</span>`
                            : `<span class="status-pill" style="background:#fee2e2; color:#dc2626; border-color:#fca5a5; font-size:11px;">EXTREME</span>`);

                    const prevBadge = item.previous_status
                        ? `<span style="font-size:11px; color:var(--text-muted); text-transform:uppercase;">${item.previous_status}</span>`
                        : `<span style="color:var(--text-muted); font-size:11px;">Initial</span>`;

                    return `
                        <tr>
                            <td style="color:var(--text-primary); font-weight:600;">${dateStr}</td>
                            <td>${statusBadge}</td>
                            <td>${prevBadge}</td>
                            <td style="color:var(--text-primary);">${item.updated_by_name || 'MDRRMO Officer'}</td>
                        </tr>
                    `;
                }).join("");
            }
        } catch (e) {
            console.error("Failed to load weather history:", e);
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="4" class="text-center" style="padding: 20px; color: var(--danger);">Failed to load history.</td></tr>`;
            }
        }
    }

    handleWeatherUpdate(data) {
        this.updateWeatherUI(data);
        const activeTab = document.querySelector(".sidebar-nav .nav-btn.active");
        if (activeTab && activeTab.getAttribute("data-tab") === "weather_control") {
            this.loadWeatherHistory();
        }
    }
}

let commandDashboard;
document.addEventListener("DOMContentLoaded", () => {
    // Always require login (no automatic login via localStorage)
    localStorage.removeItem("alerto_admin_auth"); // Clear just in case
    initAuthGateway();
});

function initAuthGateway() {
    const loginForm = document.getElementById("auth-login-form");
    const authError = document.getElementById("auth-error");

    loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const username = document.getElementById("auth-id").value;
        const password = document.getElementById("auth-pass").value;
        const btn = loginForm.querySelector("button");

        try {
            btn.textContent = "Authenticating...";
            authError.classList.add("hidden");
            const res = await fetch("/api/auth/admin-login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username, password })
            });
            const data = await res.json();
            
            if (data.success && (["mdrrmo_admin", "bfp_admin", "pnp_admin", "barangay_admin", "authority"].includes(data.user.type))) {
                sessionStorage.setItem("alerto_admin_auth", JSON.stringify(data.user));
                if (data.token) sessionStorage.setItem("alerto_admin_token", data.token);
                
                // Set Header based on role
                const dashTitle = document.querySelector(".branding-text h1");
                const dashSub = document.querySelector(".branding-text .subtext");
                if (data.user.type === 'bfp_admin') dashSub.textContent = "BFP Emergency Panel";
                if (data.user.type === 'pnp_admin') dashSub.textContent = "PNP Emergency Panel";
                if (data.user.type === 'barangay_admin') {
                    dashSub.textContent = `Barangay ${data.user.barangay} Panel`;
                    // Hide Responders, Broadcasts tab, and Assign Personnel/Unit; show Barangay Rescue Vehicles tab
                    const respondersTab = document.querySelector(".nav-btn[data-tab='responders']");
                    const broadcastTab = document.getElementById("nav-btn-broadcast");
                    const rescueVehiclesTab = document.getElementById("nav-btn-rescue-vehicles");
                    const unitGroupOnLogin = document.getElementById("dispatch-unit-group");
                    if (respondersTab) respondersTab.style.display = 'none';
                    if (broadcastTab) broadcastTab.style.display = 'none';
                    if (unitGroupOnLogin) {
                        unitGroupOnLogin.classList.add("hidden");
                        unitGroupOnLogin.style.setProperty("display", "none", "important");
                    }
                    if (rescueVehiclesTab) {
                        rescueVehiclesTab.classList.remove("hidden");
                        rescueVehiclesTab.style.display = '';
                    }
                    
                    // Show Barangay Assist button
                    const brgyBtn = document.getElementById("nav-btn-brgy-assist");
                    if (brgyBtn) brgyBtn.classList.remove("hidden");

                    // Rename Incident Logs tab to Emergency Reports for Barangay Account
                    const logsTab = document.querySelector(".nav-btn[data-tab='logs']");
                    if (logsTab) {
                        logsTab.setAttribute("title", "Emergency Reports");
                        const iconEl = logsTab.querySelector("i");
                        if (iconEl) iconEl.className = "fa-solid fa-file-shield";
                        const labelEl = logsTab.querySelector(".nav-label");
                        if (labelEl) labelEl.textContent = "Emergency Reports";
                    }
                    const logsHeading = document.querySelector("#pane-logs .pane-header h3");
                    if (logsHeading) {
                        logsHeading.textContent = `Barangay ${data.user.barangay} Emergency Reports`;
                    }
                } else if (data.user.type === 'mdrrmo_admin') {
                    // Hide Rescue Vehicles tab (Barangay accounts only); MDRRMO uses Responders tab
                    const rescueVehiclesTab = document.getElementById("nav-btn-rescue-vehicles");
                    if (rescueVehiclesTab) {
                        rescueVehiclesTab.classList.add("hidden");
                        rescueVehiclesTab.style.display = 'none';
                    }
                    // Show Barangay Requests button for MDRRMO
                    const reqsBtn = document.getElementById("nav-btn-assistance-reqs");
                    if (reqsBtn) reqsBtn.classList.remove("hidden");
                } else if (data.user.type === 'bfp_admin' || data.user.type === 'pnp_admin') {
                    const broadcastTab = document.getElementById("nav-btn-broadcast");
                    const rescueVehiclesTab = document.getElementById("nav-btn-rescue-vehicles");
                    if (broadcastTab) broadcastTab.style.display = 'none';
                    if (rescueVehiclesTab) {
                        rescueVehiclesTab.classList.add("hidden");
                        rescueVehiclesTab.style.display = 'none';
                    }
                } else {
                    const rescueVehiclesTab = document.getElementById("nav-btn-rescue-vehicles");
                    if (rescueVehiclesTab) {
                        rescueVehiclesTab.classList.add("hidden");
                        rescueVehiclesTab.style.display = 'none';
                    }
                }

                // Weather control permissions
                if (data.user.type !== 'mdrrmo_admin' && data.user.type !== 'authority') {
                    const banner = document.getElementById("weather-unauthorized-banner");
                    if (banner) banner.classList.remove("hidden");
                    const btns = document.querySelectorAll(".weather-push-btn");
                    btns.forEach(b => {
                        b.disabled = true;
                        b.style.opacity = "0.55";
                        b.style.cursor = "not-allowed";
                        b.title = "Restricted to MDRRMO Command Center";
                    });
                } else {
                    const banner = document.getElementById("weather-unauthorized-banner");
                    if (banner) banner.classList.add("hidden");
                    const btns = document.querySelectorAll(".weather-push-btn");
                    btns.forEach(b => {
                        b.disabled = false;
                        b.style.opacity = "1";
                        b.style.cursor = "pointer";
                        b.title = "";
                    });
                }

                // Hide gateway and show dashboard
                document.getElementById("auth-gateway").classList.add("hidden");
                document.getElementById("dash-header").style.display = "flex";
                document.getElementById("dash-main").style.display = "grid";
                
                // Initialize dashboard components with per-tab isolated auth token
                commandDashboard = new CommandDashboard(data.user, data.token || null);
                window.commandDashboard = commandDashboard;
            } else {
                authError.textContent = data.error || "Authentication failed.";
                authError.classList.remove("hidden");
            }
        } catch (err) {
            authError.textContent = "Network error. Is server running?";
            authError.classList.remove("hidden");
        } finally {
            btn.textContent = "Sign In";
        }
    });
}
// Global Lightbox Logic (Admin Side)
document.addEventListener("click", (e) => {
    const lightbox = document.getElementById("media-lightbox");
    const lightboxContainer = document.getElementById("lightbox-content-container");
    const lightboxClose = document.getElementById("lightbox-close");

    if (!lightbox || !lightboxContainer || !lightboxClose) return;

    if (e.target === lightboxClose || e.target === lightbox) {
        lightbox.classList.add("hidden");
        lightboxContainer.innerHTML = "";
        return;
    }

    if (e.target.tagName === "IMG" && (e.target.closest(".chat-bubble") || e.target.classList.contains("feedback-media-img") || e.target.classList.contains("id-doc-preview-img"))) {
        const img = document.createElement("img");
        img.src = e.target.src;
        lightboxContainer.innerHTML = "";
        lightboxContainer.appendChild(img);
        lightbox.classList.remove("hidden");
    } else if (e.target.tagName === "VIDEO" && e.target.closest(".chat-bubble")) {
        const video = document.createElement("video");
        video.src = e.target.src;
        video.controls = true;
        video.autoplay = true;
        lightboxContainer.innerHTML = "";
        lightboxContainer.appendChild(video);
        lightbox.classList.remove("hidden");
    }
});


