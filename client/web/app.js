/* ==========================================================================
   ALERTO-POZ: CITIZEN MOBILE CLIENT ENGINE (RE-DESIGNED CONVERSATIONAL FLOW)
   ========================================================================= */

// --- DOM POLYFILL FOR WEB COMPATIBILITY ---
(function () {
    const originalGetElementById = document.getElementById.bind(document);
    document.getElementById = function (id) {
        const el = originalGetElementById(id);
        if (!el) {
            console.warn('Polyfill: Missing DOM element created in memory:', id);
            return document.createElement('div');
        }
        return el;
    };
})();
// ------------------------------------------

// Bounding box for Pozorrubio, Pangasinan (Strict geofencing)
const GEOFENCE = {
    minLat: 16.0500,
    maxLat: 16.1800,
    minLng: 120.4800,
    maxLng: 120.6100
};

const POZORRUBIO_PLAZA = { lat: 16.1114, lng: 120.5482 };

// Server connection path for hybrid native app environments
const SERVER_URL = (window.location.protocol === 'file:' || window.location.hostname === '' || window.location.port === '5500' || window.location.port === '5501')
    ? 'https://alerto-poz.onrender.com' // Production Hosting
    : window.location.origin;


class CitizenMobileClient {
    constructor() {
        this.socket = null;
        this.activeUser = null;
        this.gps = { ...POZORRUBIO_PLAZA };
        this.incidents = [];
        this.responders = [];
        this.responderMarkers = {};

        this.isOnline = navigator.onLine;
        this.selectedCategory = null;
        this.activeIncident = null; // Current emergency report session (draft or sent)
        this.attachments = []; // Store base64 media data objects: { name, type, data }


        // Call simulation properties
        this.callTimer = null;
        this.callDuration = 0;
        this.isCallActive = false;

        // Maps & Markers
        this.homeMap = null;
        this.homeUserMarker = null;
        this.consoleMap = null;
        this.consoleUserMarker = null;

        // Active responder unit marker
        this.responderMarker = null;
        this.assignedResponderUnit = null;

        // Custom polygon overlays for hazard map pills
        this.floodOverlay = null;
        this.waterOverlay = null;
        this.bookmarkMarkersGroup = null;

        this.initDOM();
        this.setupMapSettings();
        this.isWeatherMinimized = false;
        try {
            this.isWeatherMinimized = localStorage.getItem("alerto_weather_minimized") === "true";
        } catch (_) {}
        this.initWeatherControls();
        this.checkSession();
        this.initSocket();
        this.initNetworkMonitoring();
        this.fetchWeatherStatus();
        window.addEventListener('online', () => this.fetchWeatherStatus());
        window.addEventListener('focus', () => this.fetchWeatherStatus());
    }

    ensureAuthenticated(callback) {
        if (this.activeUser) {
            callback();
        } else {
            this.switchAuthCard("login");
            this.appView.classList.remove("active");
            if (this.loadingView) this.loadingView.classList.remove("active");
            this.authView.classList.add("active");
        }
    }

    initDOM() {
        // Auth Views
        this.loadingView = document.getElementById("view-loading");
        this.authView = document.getElementById("view-auth");
        this.appView = document.getElementById("view-app");
        this.loginCard = document.getElementById("auth-login-card");
        this.registerCard = document.getElementById("auth-register-card");
        this.otpCard = document.getElementById("auth-otp-card");
        this.forgotCard = document.getElementById("auth-forgot-card");
        this.resetCard = document.getElementById("auth-reset-card");
        this.forgotOtpCard = document.getElementById("auth-reset-otp-card");

        // Auth Forms
        this.loginForm = document.getElementById("login-form");
        this.registerForm = document.getElementById("register-form");
        this.otpForm = document.getElementById("otp-form");
        this.forgotForm = document.getElementById("forgot-form");
        this.resetForm = document.getElementById("reset-form");
        this.forgotOtpForm = document.getElementById("forgot-otp-form");

        // Forgot OTP elements
        this.forgotOtpBoxes = document.querySelectorAll(".forgot-otp-box");
        this.forgotOtpTargetLabel = document.getElementById("forgot-otp-target-label");
        this.forgotOtpTimerText = document.getElementById("forgot-otp-timer-text");
        this.btnForgotResendOtp = document.getElementById("btn-forgot-resend-otp");

        // Auth Navigation Toggles
        this.signupToggle = document.getElementById("signup-toggle-action");
        this.loginToggle = document.getElementById("login-toggle-action-text");
        this.gotoForgotBtn = document.getElementById("btn-goto-forgot");
        this.backAuthBtns = document.querySelectorAll(".btn-back-auth");

        // Registration Fields & Tabs
        this.methodBtns = document.querySelectorAll(".method-btn");
        this.regMethodError = document.getElementById("reg-method-error");
        this.groupRegPhone = document.getElementById("group-register-phone");
        this.groupRegEmail = document.getElementById("group-register-email");
        this.regPassword = document.getElementById("register-password");
        this.regConfirm = document.getElementById("register-confirm");

        // Password Checklist Items
        this.chkLength = document.getElementById("chk-length");
        this.chkUpper = document.getElementById("chk-upper");
        this.chkLower = document.getElementById("chk-lower");
        this.chkNumber = document.getElementById("chk-number");

        // Draft Conflict Modal
        this.modalDraftConflict = document.getElementById("modal-draft-conflict");
        this.btnContinueDraftPrompt = document.getElementById("btn-continue-draft");
        this.btnCancelDraftPrompt = document.getElementById("btn-cancel-draft-prompt");
        this.chkSpecial = document.getElementById("chk-special");

        // Reset Password Checklist Items
        this.resetPasswordInput = document.getElementById("reset-password-input");
        this.chkResetLength = document.getElementById("chk-reset-length");
        this.chkResetUpper = document.getElementById("chk-reset-upper");
        this.chkResetLower = document.getElementById("chk-reset-lower");
        this.chkResetNumber = document.getElementById("chk-reset-number");
        this.chkResetSpecial = document.getElementById("chk-reset-special");

        // OTP inputs
        this.otpBoxes = document.querySelectorAll("#auth-otp-card .otp-box");
        this.otpTargetLabel = document.getElementById("otp-target-label");
        this.otpTimerText = document.getElementById("otp-timer-text");
        this.btnResendOtp = document.getElementById("btn-resend-otp");

        // Developer Sandbox Elements
        this.devOtpToast = document.getElementById("dev-otp-toast");
        this.devOtpCode = document.getElementById("dev-otp-code");
        this.btnAutofillOtp = document.getElementById("btn-autofill-otp");
        this.devToastClose = document.getElementById("dev-toast-close");

        // View States
        this.stateHomepage = document.getElementById("state-homepage");
        this.stateSosChat = document.getElementById("state-sos-chat");
        this.stateProfile = document.getElementById("state-profile");

        // Geolocation loader
        this.locationLoader = document.getElementById("location-loader");

        // Homepage items
        this.addressSearchInput = document.getElementById("address-search-input");
        this.gpsRecenterBtn = document.getElementById("gps-recenter");
        this.sosFab = document.getElementById("homepage-sos-fab");
        this.logoutBtn = document.getElementById("btn-profile-logout");
        this.btnProfile = document.getElementById("btn-profile");
        this.btnProfileBack = document.getElementById("btn-profile-back");

        // Pills
        this.pillFlood = document.getElementById("pill-flood");
        this.pillWater = document.getElementById("pill-water");

        // Bottom sheet Alerts Drawer
        this.alertsBadgeHome = document.getElementById("badge-alerts-home");
        this.alertsHistoryContainer = document.getElementById("broadcasts-history-list");

        // Chat View items
        this.btnChatOptClose = document.getElementById("btn-chat-opt-close");
        this.btnIncidentOptions = document.getElementById("btn-incident-options");
        this.chatOptionsMenu = document.getElementById("chat-options-menu");
        this.responderStatusDot = document.getElementById("responder-status-dot");
        this.responderStatusText = document.getElementById("responder-status-text");
        this.reportStatusBadge = document.getElementById("report-status-badge");
        this.chatGeofenceAddress = document.getElementById("chat-geofence-address");
        this.chatIncidentTime = document.getElementById("chat-incident-time");
        this.chatIncidentId = document.getElementById("chat-incident-id");
        this.btnCopyIncident = document.getElementById("btn-copy-incident");

        // Media upload elements
        this.mediaAttachmentInput = document.getElementById("media-attachment-input");
        this.btnChatPlus = document.getElementById("btn-chat-plus");

        // Dynamically create preview containers in chat controls
        this.chatControlsFooter = document.querySelector(".chat-footer-controls");
        this.previewsContainer = document.createElement("div");
        this.previewsContainer.className = "chat-media-preview-container hidden";
        this.previewsContainer.id = "chat-media-previews";
        const inputWrapper = document.querySelector(".chat-input-wrapper");
        if (this.chatControlsFooter && inputWrapper) {
            this.chatControlsFooter.insertBefore(this.previewsContainer, inputWrapper);
        }


        // Conversational Elements
        this.chatMessagesContainer = document.getElementById("chat-messages-container");
        this.dynamicChatFeed = document.getElementById("dynamic-chat-feed");
        this.chatNotesForm = document.getElementById("chat-notes-form");
        this.chatDetailsInput = document.getElementById("chat-details-input");
        this.chatSendBtn = document.getElementById("btn-chat-send");
        this.seenMessageIds = new Set();
        this.pendingUploadRetries = {};
        this.isActivatingIncident = false;
        this.previewVideoObjectUrl = null;



        // Voice / Video Call Elements
        this.btnAudioCall = document.getElementById("btn-audio-call");
        this.btnVideoCall = document.getElementById("btn-video-call");
        this.callOverlay = document.getElementById("call-overlay");
        this.callVideoGrid = document.getElementById("call-video-grid");
        this.callVoiceProfile = document.getElementById("call-voice-profile");
        this.callTypeTitle = document.getElementById("call-type-title");
        this.callConnectionStatus = document.getElementById("call-connection-status");
        this.callTimerLabel = document.getElementById("call-timer-label");
        this.btnHangupCall = document.getElementById("btn-hangup-call");
        this.voiceWaves = document.getElementById("voice-waves");

        // Global push toast close
        this.pushToast = document.getElementById("ios-notification-toast");
        this.pushToastClose = document.getElementById("push-toast-close");
        this.pushToastHeader = document.getElementById("push-toast-header");
        this.pushToastBody = document.getElementById("push-toast-body");

        // Binding Event Handlers
        // Login Submit
        this.loginForm.addEventListener("submit", (e) => {
            e.preventDefault();
            this.handleLoginSubmit();
        });

        // Register Submit
        this.registerForm.addEventListener("submit", (e) => {
            e.preventDefault();
            this.handleRegisterSubmit();
        });

        // OTP Submit
        this.otpForm.addEventListener("submit", (e) => {
            e.preventDefault();
            this.handleOtpSubmit();
        });

        // Forgot Submit
        this.forgotForm.addEventListener("submit", (e) => {
            e.preventDefault();
            this.handleForgotSubmit();
        });

        // Reset Submit
        this.resetForm.addEventListener("submit", (e) => {
            e.preventDefault();
            this.handleResetSubmit();
        });

        // Forgot OTP Submit
        if (this.forgotOtpForm) {
            this.forgotOtpForm.addEventListener("submit", (e) => {
                e.preventDefault();
                this.handleForgotOtpSubmit();
            });
        }

        // Forgot OTP auto-tab
        this.forgotOtpBoxes.forEach((box, idx) => {
            box.addEventListener("input", (e) => {
                if (box.value && idx < this.forgotOtpBoxes.length - 1) {
                    this.forgotOtpBoxes[idx + 1].focus();
                }
            });
            box.addEventListener("keydown", (e) => {
                if (e.key === "Backspace" && !box.value && idx > 0) {
                    this.forgotOtpBoxes[idx - 1].focus();
                }
            });
        });

        // Forgot OTP Resend
        if (this.btnForgotResendOtp) {
            this.btnForgotResendOtp.addEventListener("click", () => {
                this.handleForgotResendOtp();
            });
        }

        // Card navigation
        this.signupToggle.addEventListener("click", (e) => {
            e.preventDefault();
            this.switchAuthCard("register");
        });

        this.loginToggle.addEventListener("click", (e) => {
            e.preventDefault();
            this.switchAuthCard("login");
        });

        this.gotoForgotBtn = document.getElementById("btn-goto-forgot");
        if (this.gotoForgotBtn) {
            this.gotoForgotBtn.addEventListener("click", (e) => {
                e.preventDefault();
                this.switchAuthCard("forgot");
            });
        }

        this.backAuthBtns.forEach(btn => {
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                this.switchAuthCard("login");
            });
        });

        // Register Tabs
        this.methodBtns.forEach(btn => {
            btn.addEventListener("click", () => {
                this.methodBtns.forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                if (this.regMethodError) this.regMethodError.classList.add("hidden");

                const method = btn.getAttribute("data-method");
                if (method === "phone") {
                    this.groupRegPhone.classList.remove("hidden");
                    this.groupRegEmail.classList.add("hidden");
                    document.getElementById("register-email").value = "";
                    document.getElementById("register-email").required = false;
                    document.getElementById("register-phone").required = true;
                } else {
                    this.groupRegEmail.classList.remove("hidden");
                    this.groupRegPhone.classList.add("hidden");
                    document.getElementById("register-phone").value = "";
                    document.getElementById("register-phone").required = false;
                    document.getElementById("register-email").required = true;
                }
            });
        });

        // Password eye show/hide buttons
        const passwordToggles = document.querySelectorAll(".password-toggle-btn");
        passwordToggles.forEach(toggle => {
            const toggleVisibility = (e) => {
                e.preventDefault(); // Prevent input from losing focus
                const input = toggle.parentElement.querySelector("input");
                const icon = toggle.querySelector("i");
                if (input.type === "password") {
                    input.type = "text";
                    icon.className = "fa-solid fa-eye";
                } else {
                    input.type = "password";
                    icon.className = "fa-solid fa-eye-slash";
                }
            };
            toggle.addEventListener("click", toggleVisibility);
            toggle.addEventListener("touchstart", toggleVisibility, { passive: false });
        });

        // Password strength checklists
        this.regPassword.addEventListener("input", () => {
            this.validatePasswordStrength(this.regPassword.value, "register");
        });

        this.resetPasswordInput.addEventListener("input", () => {
            this.validatePasswordStrength(this.resetPasswordInput.value, "reset");
        });

        // OTP inputs auto-tabbing cursor
        this.otpBoxes.forEach((box, idx) => {
            box.addEventListener("input", (e) => {
                const val = box.value;
                if (val && idx < this.otpBoxes.length - 1) {
                    this.otpBoxes[idx + 1].focus();
                }
            });

            box.addEventListener("keydown", (e) => {
                if (e.key === "Backspace" && !box.value && idx > 0) {
                    this.otpBoxes[idx - 1].focus();
                }
            });
        });

        // Resend OTP button
        this.btnResendOtp.addEventListener("click", () => {
            this.handleResendOtpTrigger();
        });

        // Dev sandbox autofill & dismiss
        this.btnAutofillOtp.addEventListener("click", () => {
            const code = this.devOtpCode.textContent;
            if (code && code !== "------") {
                if (this.currentAuthCard === "otp") {
                    for (let i = 0; i < 6; i++) {
                        this.otpBoxes[i].value = code[i];
                    }
                    this.otpBoxes[5].focus();
                } else if (this.currentAuthCard === "forgotOtp") {
                    for (let i = 0; i < 6; i++) {
                        if (this.forgotOtpBoxes[i]) {
                            this.forgotOtpBoxes[i].value = code[i];
                        }
                    }
                    if (this.forgotOtpBoxes[5]) this.forgotOtpBoxes[5].focus();
                }
            }
        });

        this.devToastClose.addEventListener("click", () => {
            this.devOtpToast.classList.add("hidden");
        });

        this.gpsRecenterBtn.addEventListener("click", () => {
            this.locateMe();
        });

        // Logout listener moved to handle custom modal directly

        if (this.btnProfile) {
            this.btnProfile.addEventListener("click", () => this.ensureAuthenticated(() => this.transitionAppState("profile")));
        }

        if (this.btnProfileBack) {
            this.btnProfileBack.addEventListener("click", () => this.transitionAppState("homepage"));
        }

        this.pillFlood.addEventListener("click", () => this.ensureAuthenticated(() => this.toggleFloodLayer()));
        this.pillWater.addEventListener("click", () => this.ensureAuthenticated(() => this.toggleWaterLayer()));

        this.sosFab.addEventListener("click", () => this.ensureAuthenticated(() => this.triggerSOSFlow()));

        if (this.btnContinueDraftPrompt) {
            this.btnContinueDraftPrompt.addEventListener("click", () => {
                this.modalDraftConflict.classList.add("hidden");
                if (this.conflictIncident) {
                    this.continueDraft(this.conflictIncident);
                }
            });
        }

        if (this.btnCancelDraftPrompt) {
            this.btnCancelDraftPrompt.addEventListener("click", () => {
                this.modalDraftConflict.classList.add("hidden");
                if (this.conflictIncident) {
                    this.cancelDraft(this.conflictIncident.id);
                }
            });
        }

        const btnBannerContinue = document.getElementById("btn-banner-continue");
        if (btnBannerContinue) {
            btnBannerContinue.addEventListener("click", () => {
                if (this.activeIncident) {
                    this.transitionAppState("chat");
                }
            });
        }

        const btnBannerClose = document.getElementById("btn-banner-close");
        if (btnBannerClose) {
            btnBannerClose.addEventListener("click", () => {
                this.isBannerDismissed = true;
                const banner = document.getElementById("banner-active-emergency");
                if (banner) banner.classList.add("hidden");
            });
        }

        // History Modal Listeners
        const btnMenuHistory = document.getElementById("btn-menu-history");
        const btnUserHistory = document.getElementById("btn-user-history");
        const btnHistoryBack = document.getElementById("btn-history-back");
        const modalHistory = document.getElementById("modal-history");

        const openHistory = () => {
            if (modalHistory) modalHistory.classList.remove("hidden");
            sessionStorage.setItem("alerto-last-modal", "history");
            this.loadHistory();
        };

        const closeHistory = () => {
            if (modalHistory) modalHistory.classList.add("hidden");
            sessionStorage.removeItem("alerto-last-modal");
        };

        if (btnMenuHistory) btnMenuHistory.addEventListener("click", () => this.ensureAuthenticated(openHistory));
        if (btnUserHistory) btnUserHistory.addEventListener("click", () => this.ensureAuthenticated(openHistory));
        if (btnHistoryBack) btnHistoryBack.addEventListener("click", closeHistory);

        // History Details Listeners
        const modalHistoryDetails = document.getElementById("modal-history-details");
        const btnHistoryDetailsBack = document.getElementById("btn-history-details-back");
        if (btnHistoryDetailsBack) {
            btnHistoryDetailsBack.addEventListener("click", () => {
                if (modalHistoryDetails) modalHistoryDetails.classList.add("hidden");
            });
        }

        // Search & Filters for History
        const historySearch = document.getElementById("history-search");
        const historyType = document.getElementById("history-filter-type");
        const historyStatus = document.getElementById("history-filter-status");

        const triggerRender = () => this.renderHistoryList();
        if (historySearch) historySearch.addEventListener("input", triggerRender);
        if (historyType) historyType.addEventListener("change", triggerRender);
        if (historyStatus) historyStatus.addEventListener("change", triggerRender);

        // 3-dot options menu toggle
        if (this.btnIncidentOptions && this.chatOptionsMenu) {
            this.btnIncidentOptions.addEventListener("click", (e) => {
                e.stopPropagation();
                this.chatOptionsMenu.classList.toggle("hidden");
            });

            // Close dropdown when clicking outside
            document.addEventListener("click", (e) => {
                if (!this.chatOptionsMenu.contains(e.target) && !this.btnIncidentOptions.contains(e.target)) {
                    this.chatOptionsMenu.classList.add("hidden");
                }
            });
        }

        if (this.btnChatOptClose) {
            this.btnChatOptClose.addEventListener("click", () => {
                this.chatOptionsMenu.classList.add("hidden"); // close dropdown first
                this.closeIncidentFlow();
            });
        }

        this.btnCopyIncident.addEventListener("click", () => {
            navigator.clipboard.writeText(this.chatIncidentId.textContent);
            alert("Incident ID copied to clipboard!");
        });

        const btnBell = document.getElementById("btn-notifications-bell");
        const alertsSheet = document.getElementById("alerts-sheet");
        const btnCloseAlertsSheet = document.getElementById("btn-close-alerts-sheet");
        const sheetDragHandle = document.getElementById("sheet-drag-handle");
        const alertsOverlay = document.getElementById("alerts-overlay");

        const toggleAlertsSheet = (forceClose = false) => {
            if (!alertsSheet) return;
            const isCollapsed = alertsSheet.classList.contains("collapsed");
            
            if (isCollapsed && !forceClose) {
                alertsSheet.classList.remove("collapsed");
                alertsSheet.classList.add("expanded");
                if (alertsOverlay) alertsOverlay.classList.remove("hidden");
            } else {
                alertsSheet.classList.remove("expanded");
                alertsSheet.classList.add("collapsed");
                if (alertsOverlay) alertsOverlay.classList.add("hidden");
            }
        };

        if (btnBell) {
            btnBell.addEventListener("click", () => {
                toggleAlertsSheet();
            });
        }
        if (btnCloseAlertsSheet) {
            btnCloseAlertsSheet.addEventListener("click", () => toggleAlertsSheet(true));
        }
        if (sheetDragHandle) {
            sheetDragHandle.addEventListener("click", () => toggleAlertsSheet(true));
        }
        if (alertsOverlay) {
            alertsOverlay.addEventListener("click", () => toggleAlertsSheet(true));
        }

        this.chatNotesForm.addEventListener("submit", (e) => {
            e.preventDefault();
            this.sendChatNotes();
        });

        // Passcode settings logic
        this.btnMenuPasscode = document.getElementById("btn-menu-passcode");
        this.modalPasscode = document.getElementById("modal-passcode");
        this.btnCancelPasscode = document.getElementById("btn-cancel-passcode");
        this.btnSavePasscode = document.getElementById("btn-save-passcode");

        if (this.btnMenuPasscode) {
            this.btnMenuPasscode.addEventListener("click", () => {
                const msgEl = document.getElementById("passcode-msg");
                const curContainer = document.getElementById("current-passcode-container");
                const confirmPass = document.getElementById("input-confirm-passcode");

                document.getElementById("input-current-passcode").value = "";
                document.getElementById("input-new-passcode").value = "";
                if (confirmPass) confirmPass.value = "";

                if (this.activeUser && (this.activeUser.hasPasscode || this.activeUser.passcode === "SET")) {
                    if (msgEl) msgEl.textContent = "Enter your current passcode to create a new one.";
                    if (curContainer) curContainer.style.display = "block";
                } else {
                    if (msgEl) msgEl.textContent = "You don't have a passcode yet. Create one to secure sensitive actions.";
                    if (curContainer) curContainer.style.display = "none";
                }

                if (this.modalPasscode) this.modalPasscode.classList.remove("hidden");
            });
        }

        if (this.btnCancelPasscode) {
            this.btnCancelPasscode.addEventListener("click", () => {
                if (this.modalPasscode) this.modalPasscode.classList.add("hidden");
            });
        }
        if (this.btnSavePasscode) {
            this.btnSavePasscode.addEventListener("click", () => this.savePasscode());
        }



        // Plus (+) button clicks trigger file input dialog (Gallery)
        this.btnChatPlus.addEventListener("click", () => {
            this.mediaAttachmentInput.removeAttribute("capture");
            this.mediaAttachmentInput.setAttribute("accept", "image/*,video/*");
            this.mediaAttachmentInput.setAttribute("multiple", "multiple");
            this.mediaAttachmentInput.click();
        });

        this.cameraFacingMode = 'environment'; // Default to back camera for mobile web
        this.cameraMode = 'photo'; // Default to photo mode
        this.cameraMediaRecorder = null;
        this.cameraRecordedChunks = [];
        this.cameraRecordTimer = null;
        this.cameraRecordSeconds = 0;
        this.capturedCameraType = 'image';

        const updateCameraModeUI = () => {
            const btnPhoto = document.getElementById("btn-camera-mode-photo");
            const btnVideo = document.getElementById("btn-camera-mode-video");
            const btnCapture = document.getElementById("btn-camera-capture");
            const title = document.getElementById("camera-modal-title");
            
            if (this.cameraMode === 'photo') {
                if (btnPhoto) {
                    btnPhoto.style.background = "rgba(245, 158, 11, 0.2)";
                    btnPhoto.style.border = "1.5px solid #f59e0b";
                    btnPhoto.style.color = "#f59e0b";
                    btnPhoto.style.fontWeight = "bold";
                }
                if (btnVideo) {
                    btnVideo.style.background = "transparent";
                    btnVideo.style.border = "1.5px solid transparent";
                    btnVideo.style.color = "#94a3b8";
                    btnVideo.style.fontWeight = "500";
                }
                if (btnCapture) {
                    btnCapture.textContent = "Capture Photo";
                    btnCapture.style.background = "#3b82f6";
                }
                if (title) title.textContent = "Camera (Photo)";
            } else {
                if (btnVideo) {
                    btnVideo.style.background = "rgba(239, 68, 68, 0.2)";
                    btnVideo.style.border = "1.5px solid #ef4444";
                    btnVideo.style.color = "#ef4444";
                    btnVideo.style.fontWeight = "bold";
                }
                if (btnPhoto) {
                    btnPhoto.style.background = "transparent";
                    btnPhoto.style.border = "1.5px solid transparent";
                    btnPhoto.style.color = "#94a3b8";
                    btnPhoto.style.fontWeight = "500";
                }
                if (btnCapture) {
                    btnCapture.textContent = "Record Video";
                    btnCapture.style.background = "#ef4444";
                }
                if (title) title.textContent = "Camera (Video)";
            }
        };

        const startCamera = async (videoElement) => {
            const errBox = document.getElementById("camera-error-message");
            const errText = document.getElementById("camera-error-text");
            if (errBox) errBox.style.display = "none";

            if (this.cameraStream) {
                this.cameraStream.getTracks().forEach(track => track.stop());
                this.cameraStream = null;
            }

            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                if (errBox) {
                    errBox.style.display = "block";
                    if (errText) errText.textContent = "Camera API is not supported in this browser or context (requires HTTPS or localhost). You can still attach files using the attachment button.";
                }
                return;
            }

            try {
                // In video mode, also request audio if possible
                const constraints = {
                    video: { facingMode: this.cameraFacingMode }
                };
                if (this.cameraMode === 'video') {
                    constraints.audio = true;
                }

                try {
                    this.cameraStream = await navigator.mediaDevices.getUserMedia(constraints);
                } catch (audioErr) {
                    // If audio fails (e.g. no microphone), fallback to video only
                    if (this.cameraMode === 'video') {
                        this.cameraStream = await navigator.mediaDevices.getUserMedia({
                            video: { facingMode: this.cameraFacingMode },
                            audio: false
                        });
                    } else {
                        throw audioErr;
                    }
                }

                videoElement.srcObject = this.cameraStream;
                videoElement.style.display = "";
            } catch (err) {
                console.error("Camera access denied or unavailable", err);
                if (errBox) {
                    errBox.style.display = "block";
                    if (errText) {
                        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                            errText.textContent = "Camera permission was denied. Please allow camera and microphone access in your browser settings to continue.";
                        } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
                            errText.textContent = "No camera was found on your device.";
                        } else {
                            errText.textContent = "Camera access error: " + (err.message || err.name || "Unknown error");
                        }
                    }
                }
            }
        };

        const switchCameraMode = async (mode) => {
            if (this.cameraMediaRecorder && this.cameraMediaRecorder.state === "recording") {
                return; // Don't switch modes while recording
            }
            if (this.cameraMode === mode) return;
            this.cameraMode = mode;
            updateCameraModeUI();

            const video = document.getElementById("camera-video-feed");
            if (video && this.cameraStream) {
                // If switching to video, restart stream with audio if available
                await startCamera(video);
            }
        };

        const btnChatCamera = document.getElementById("btn-chat-camera");
        if (btnChatCamera) {
            btnChatCamera.addEventListener("click", async () => {
                const modal = document.getElementById("modal-camera-capture");
                const video = document.getElementById("camera-video-feed");
                if (modal && video) {
                    // Open camera directly in Photo mode by default with no intermediate selection dialog
                    this.cameraMode = 'photo';
                    updateCameraModeUI();
                    modal.classList.remove("hidden");
                    await startCamera(video);
                }
            });
        }

        const btnModePhoto = document.getElementById("btn-camera-mode-photo");
        if (btnModePhoto) {
            btnModePhoto.addEventListener("click", () => switchCameraMode('photo'));
        }

        const btnModeVideo = document.getElementById("btn-camera-mode-video");
        if (btnModeVideo) {
            btnModeVideo.addEventListener("click", () => switchCameraMode('video'));
        }

        // Swipe gesture to switch between Photo and Video
        const cameraFeed = document.getElementById("camera-video-feed");
        const cameraModalCard = document.querySelector("#modal-camera-capture .modal-card");
        let touchStartX = 0;
        let touchStartY = 0;

        const onTouchStart = (e) => {
            touchStartX = e.changedTouches[0].screenX;
            touchStartY = e.changedTouches[0].screenY;
        };

        const onTouchEnd = (e) => {
            const touchEndX = e.changedTouches[0].screenX;
            const touchEndY = e.changedTouches[0].screenY;
            const dx = touchEndX - touchStartX;
            const dy = touchEndY - touchStartY;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
                if (dx < 0) {
                    // Swiped left -> Video mode
                    switchCameraMode('video');
                } else {
                    // Swiped right -> Photo mode
                    switchCameraMode('photo');
                }
            }
        };

        if (cameraFeed) {
            cameraFeed.addEventListener("touchstart", onTouchStart, { passive: true });
            cameraFeed.addEventListener("touchend", onTouchEnd, { passive: true });
        }
        if (cameraModalCard) {
            cameraModalCard.addEventListener("touchstart", onTouchStart, { passive: true });
            cameraModalCard.addEventListener("touchend", onTouchEnd, { passive: true });
        }

        const btnCameraSwitch = document.getElementById("btn-camera-switch");
        if (btnCameraSwitch) {
            btnCameraSwitch.addEventListener("click", async () => {
                if (this.cameraMediaRecorder && this.cameraMediaRecorder.state === "recording") return;
                this.cameraFacingMode = this.cameraFacingMode === 'environment' ? 'user' : 'environment';
                const video = document.getElementById("camera-video-feed");
                if (video) {
                    await startCamera(video);
                }
            });
        }

        // Camera modal button listeners
        const btnCameraCancel = document.getElementById("btn-camera-cancel");
        const btnCameraCancelPreview = document.getElementById("btn-camera-cancel-preview");
        
        const closeCameraModal = () => {
            if (this.cameraMediaRecorder && this.cameraMediaRecorder.state === "recording") {
                try {
                    if (typeof this.cameraMediaRecorder.requestData === 'function') {
                        this.cameraMediaRecorder.requestData();
                    }
                    this.cameraMediaRecorder.stop();
                } catch (_) {}
            }
            if (this.cameraRecordTimer) {
                clearInterval(this.cameraRecordTimer);
                this.cameraRecordTimer = null;
            }
            const recIndicator = document.getElementById("camera-recording-indicator");
            if (recIndicator) recIndicator.style.display = "none";

            const modal = document.getElementById("modal-camera-capture");
            if (modal) modal.classList.add("hidden");
            if (this.cameraStream) {
                this.cameraStream.getTracks().forEach(track => track.stop());
                this.cameraStream = null;
            }
            // Reset to capture phase
            const video = document.getElementById("camera-video-feed");
            const previewImg = document.getElementById("camera-preview-img");
            const previewVideo = document.getElementById("camera-preview-video");
            const actionsCapture = document.getElementById("camera-actions-capture");
            const actionsPreview = document.getElementById("camera-actions-preview");
            const btnCapture = document.getElementById("btn-camera-capture");
            const errBox = document.getElementById("camera-error-message");

            if (this.previewVideoObjectUrl) {
                try { URL.revokeObjectURL(this.previewVideoObjectUrl); } catch (_) {}
                this.previewVideoObjectUrl = null;
            }

            if (video) video.style.display = "";
            if (previewImg) { previewImg.style.display = "none"; previewImg.src = ""; }
            if (previewVideo) {
                previewVideo.style.display = "none";
                previewVideo.pause();
                previewVideo.src = "";
            }
            if (actionsCapture) actionsCapture.style.display = "flex";
            if (actionsPreview) actionsPreview.style.display = "none";
            if (btnCapture) {
                btnCapture.textContent = this.cameraMode === 'video' ? "Record Video" : "Capture Photo";
                btnCapture.style.background = this.cameraMode === 'video' ? "#ef4444" : "#3b82f6";
                btnCapture.disabled = false;
            }
            if (errBox) errBox.style.display = "none";
            this.capturedCameraBlob = null;
            this.capturedCameraType = 'image';
            this.cameraRecordedChunks = [];
        };

        if (btnCameraCancel) btnCameraCancel.addEventListener("click", closeCameraModal);
        if (btnCameraCancelPreview) btnCameraCancelPreview.addEventListener("click", closeCameraModal);

        // Capture / Record button
        const btnCameraCapture = document.getElementById("btn-camera-capture");
        if (btnCameraCapture) {
            btnCameraCapture.addEventListener("click", () => {
                const video = document.getElementById("camera-video-feed");
                const canvas = document.getElementById("camera-canvas");
                const previewImg = document.getElementById("camera-preview-img");
                const previewVideo = document.getElementById("camera-preview-video");
                const actionsCapture = document.getElementById("camera-actions-capture");
                const actionsPreview = document.getElementById("camera-actions-preview");
                const recIndicator = document.getElementById("camera-recording-indicator");
                const recordTime = document.getElementById("camera-record-time");

                if (this.cameraMode === 'photo') {
                    // Photo Mode: snapshot immediately
                    if (video && canvas) {
                        canvas.width = video.videoWidth || 640;
                        canvas.height = video.videoHeight || 480;
                        const ctx = canvas.getContext("2d");
                        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                        
                        const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
                        if (previewImg) { previewImg.src = dataUrl; previewImg.style.display = "block"; }
                        if (previewVideo) previewVideo.style.display = "none";
                        video.style.display = "none";
                        if (actionsCapture) actionsCapture.style.display = "none";
                        if (actionsPreview) actionsPreview.style.display = "flex";
                        
                        this.capturedCameraType = 'image';
                        canvas.toBlob((blob) => {
                            this.capturedCameraBlob = blob;
                        }, "image/jpeg", 0.9);
                    }
                } else {
                    // Video Mode: Start or Stop recording
                    if (this.cameraMediaRecorder && this.cameraMediaRecorder.state === "recording") {
                        // Stop recording safely
                        try {
                            if (typeof this.cameraMediaRecorder.requestData === 'function') {
                                this.cameraMediaRecorder.requestData();
                            }
                            this.cameraMediaRecorder.stop();
                        } catch (err) {
                            console.error("Error stopping recorder:", err);
                        }
                    } else {
                        // Start recording
                        if (!this.cameraStream) return;
                        this.cameraRecordedChunks = [];
                        
                        const candidateTypes = [
                            'video/webm;codecs=vp8,opus',
                            'video/webm;codecs=vp9,opus',
                            'video/webm',
                            'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
                            'video/mp4'
                        ];
                        let chosenMime = '';
                        if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
                            for (const cType of candidateTypes) {
                                if (MediaRecorder.isTypeSupported(cType)) {
                                    chosenMime = cType;
                                    break;
                                }
                            }
                        }

                        try {
                            const options = chosenMime ? { mimeType: chosenMime } : undefined;
                            this.cameraMediaRecorder = options ? new MediaRecorder(this.cameraStream, options) : new MediaRecorder(this.cameraStream);
                        } catch (recErr) {
                            console.warn("Could not create MediaRecorder with options, fallback:", recErr);
                            this.cameraMediaRecorder = new MediaRecorder(this.cameraStream);
                        }

                        this.cameraMediaRecorder.ondataavailable = (event) => {
                            if (event.data && event.data.size > 0) {
                                this.cameraRecordedChunks.push(event.data);
                            }
                        };

                        this.cameraMediaRecorder.onstop = () => {
                            if (this.cameraRecordTimer) {
                                clearInterval(this.cameraRecordTimer);
                                this.cameraRecordTimer = null;
                            }
                            if (recIndicator) recIndicator.style.display = "none";

                            const finalType = (this.cameraMediaRecorder && this.cameraMediaRecorder.mimeType) || chosenMime || 'video/webm';
                            const videoBlob = new Blob(this.cameraRecordedChunks, { type: finalType });
                            this.capturedCameraBlob = videoBlob;
                            this.capturedCameraType = 'video';

                            if (this.previewVideoObjectUrl) {
                                try { URL.revokeObjectURL(this.previewVideoObjectUrl); } catch (_) {}
                            }
                            this.previewVideoObjectUrl = URL.createObjectURL(videoBlob);

                            if (previewVideo) {
                                previewVideo.src = this.previewVideoObjectUrl;
                                previewVideo.controls = true;
                                previewVideo.playsInline = true;
                                previewVideo.preload = "metadata";
                                previewVideo.style.display = "block";
                            }
                            if (previewImg) previewImg.style.display = "none";
                            video.style.display = "none";
                            if (actionsCapture) actionsCapture.style.display = "none";
                            if (actionsPreview) actionsPreview.style.display = "flex";
                        };

                        try {
                            this.cameraMediaRecorder.start(1000);
                        } catch (startErr) {
                            console.warn("Failed starting recorder with timeslice, fallback to start():", startErr);
                            this.cameraMediaRecorder.start();
                        }

                        btnCameraCapture.textContent = "Stop Recording";
                        btnCameraCapture.style.background = "#dc2626";

                        this.cameraRecordSeconds = 0;
                        if (recordTime) recordTime.textContent = "00:00 / 00:30";
                        if (recIndicator) recIndicator.style.display = "flex";

                        this.cameraRecordTimer = setInterval(() => {
                            this.cameraRecordSeconds++;
                            const mins = String(Math.floor(this.cameraRecordSeconds / 60)).padStart(2, '0');
                            const secs = String(this.cameraRecordSeconds % 60).padStart(2, '0');
                            if (recordTime) recordTime.textContent = `${mins}:${secs} / 00:30`;
                            if (this.cameraRecordSeconds >= 30) {
                                if (this.cameraMediaRecorder && this.cameraMediaRecorder.state === "recording") {
                                    try {
                                        if (typeof this.cameraMediaRecorder.requestData === 'function') {
                                            this.cameraMediaRecorder.requestData();
                                        }
                                        this.cameraMediaRecorder.stop();
                                    } catch (_) {}
                                }
                            }
                        }, 1000);
                    }
                }
            });
        }

        // Retake button — go back to live camera feed
        const btnCameraRetake = document.getElementById("btn-camera-retake");
        if (btnCameraRetake) {
            btnCameraRetake.addEventListener("click", () => {
                const video = document.getElementById("camera-video-feed");
                const previewImg = document.getElementById("camera-preview-img");
                const previewVideo = document.getElementById("camera-preview-video");
                const actionsCapture = document.getElementById("camera-actions-capture");
                const actionsPreview = document.getElementById("camera-actions-preview");
                const btnCapture = document.getElementById("btn-camera-capture");

                if (this.previewVideoObjectUrl) {
                    try { URL.revokeObjectURL(this.previewVideoObjectUrl); } catch (_) {}
                    this.previewVideoObjectUrl = null;
                }
                if (video) video.style.display = "";
                if (previewImg) { previewImg.style.display = "none"; previewImg.src = ""; }
                if (previewVideo) {
                    previewVideo.style.display = "none";
                    previewVideo.pause();
                    previewVideo.src = "";
                }
                if (actionsCapture) actionsCapture.style.display = "flex";
                if (actionsPreview) actionsPreview.style.display = "none";
                if (btnCapture) {
                    btnCapture.textContent = this.cameraMode === 'video' ? "Record Video" : "Capture Photo";
                    btnCapture.style.background = this.cameraMode === 'video' ? "#ef4444" : "#3b82f6";
                    btnCapture.disabled = false;
                }
                this.capturedCameraBlob = null;
                this.cameraRecordedChunks = [];
            });
        }

        // Confirm button — send the captured photo or recorded video
        const btnCameraConfirm = document.getElementById("btn-camera-confirm");
        if (btnCameraConfirm) {
            btnCameraConfirm.addEventListener("click", async () => {
                if (btnCameraConfirm.disabled) return;
                if (!this.capturedCameraBlob) {
                    closeCameraModal();
                    return;
                }
                btnCameraConfirm.disabled = true;
                const blobToUpload = this.capturedCameraBlob;
                const typeToUpload = this.capturedCameraType;

                let file;
                if (typeToUpload === 'video') {
                    const mime = blobToUpload.type || 'video/webm';
                    let ext = 'webm';
                    if (mime.includes('mp4')) ext = 'mp4';
                    else if (mime.includes('quicktime') || mime.includes('mov')) ext = 'mov';
                    file = new File([blobToUpload], `camera-video-${Date.now()}.${ext}`, { type: mime });
                } else {
                    file = new File([blobToUpload], `camera-capture-${Date.now()}.jpg`, { type: "image/jpeg" });
                }

                closeCameraModal();
                btnCameraConfirm.disabled = false;

                await this.uploadMediaAttachment(file, typeToUpload);
            });
        }

        this.mediaAttachmentInput.addEventListener("change", (e) => {
            this.handleMediaUpload(e);
        });

        // Calling buttons
        this.btnAudioCall.addEventListener("click", () => this.startCall("audio"));
        this.btnVideoCall.addEventListener("click", () => this.startCall("video"));
        this.btnHangupCall.addEventListener("click", () => this.endCall());

        // Category selection
        const categoryButtons = document.querySelectorAll(".chat-category-btn");
        categoryButtons.forEach(btn => {
            btn.addEventListener("click", () => {
                if (this.activeIncident && (this.activeIncident.has_sent_messages || (this.activeIncident.status && this.activeIncident.status !== 'draft'))) {
                    return; // Prevent changing category after submission
                }
                categoryButtons.forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                const catGrid = btn.closest(".emergency-categories-grid");
                this.selectedCategory = btn.getAttribute("data-cat");
                this.updateSOSCategory(this.selectedCategory);
            });
        });
        this.pushToastClose.addEventListener("click", () => {
            this.pushToast.classList.add("hidden");
            this.pushToast.style.animation = "";
            this.pushToast.style.background = "";
            this.pushToast.style.color = "";
            if (this.hardwareAlarmInterval) {
                clearInterval(this.hardwareAlarmInterval);
                this.hardwareAlarmInterval = null;
            }
            if ('speechSynthesis' in window) {
                window.speechSynthesis.cancel();
            }
        });
        this.initProfileEvents();
    }

    initProfileEvents() {
        // Back Button
        const __el_btn_profile_back = document.getElementById("btn-profile-back"); if (__el_btn_profile_back) __el_btn_profile_back.addEventListener("click", () => {
            this.transitionAppState("home");
        });

        // Logout
        const __el_btn_profile_logout = document.getElementById("btn-profile-logout"); if (__el_btn_profile_logout) __el_btn_profile_logout.addEventListener("click", () => {
            document.getElementById("modal-logout-confirm").classList.remove("hidden");
        });
        const __el_btn_cancel_logout = document.getElementById("btn-cancel-logout"); if (__el_btn_cancel_logout) __el_btn_cancel_logout.addEventListener("click", () => {
            document.getElementById("modal-logout-confirm").classList.add("hidden");
        });
        const __el_btn_confirm_logout = document.getElementById("btn-confirm-logout"); if (__el_btn_confirm_logout) __el_btn_confirm_logout.addEventListener("click", () => {
            document.getElementById("modal-logout-confirm").classList.add("hidden");
            this.handleLogoutToggle(true); // pass true to bypass native confirm
        });

        // Map Settings
        const __el_btn_menu_mapsettings = document.getElementById("btn-menu-mapsettings"); if (__el_btn_menu_mapsettings) __el_btn_menu_mapsettings.addEventListener("click", async () => {
            document.getElementById("modal-map-settings").classList.remove("hidden");
            try {
                const res = await fetch(`${SERVER_URL}/api/user/map-settings/${this.activeUser.id}`);
                const data = await res.json();
                if (data && data.user_id) {
                    document.getElementById("setting-map-type").value = data.map_type;
                    document.getElementById("setting-nav-pref").value = data.navigation_preference;
                    document.getElementById("setting-notif-rad").value = data.notification_radius;
                    document.getElementById("val-notif-rad").innerText = data.notification_radius;
                    document.getElementById("setting-alert-rad").value = data.emergency_alert_radius;
                    document.getElementById("val-alert-rad").innerText = data.emergency_alert_radius;
                    document.getElementById("setting-live-location").checked = !!data.live_location;
                    document.getElementById("setting-gps-enabled").checked = !!data.gps_enabled;
                    document.getElementById("setting-real-time-tracking").checked = !!data.real_time_tracking;
                    document.getElementById("setting-show-traffic").checked = !!data.show_traffic;
                    document.getElementById("setting-show-disaster").checked = !!data.show_disaster_zones;
                    document.getElementById("setting-show-evacuation").checked = !!data.show_evacuation_centers;
                    document.getElementById("setting-show-boundaries").checked = !!data.show_barangay_boundaries;
                    document.getElementById("setting-auto-refresh").checked = !!data.auto_refresh;
                    document.getElementById("setting-dark-mode").checked = !!data.dark_mode;
                }
            } catch (e) { console.error(e); }
        });

        const __el_setting_notif_rad = document.getElementById("setting-notif-rad"); if (__el_setting_notif_rad) __el_setting_notif_rad.addEventListener("input", (e) => {
            document.getElementById("val-notif-rad").innerText = e.target.value;
        });
        const __el_setting_alert_rad = document.getElementById("setting-alert-rad"); if (__el_setting_alert_rad) __el_setting_alert_rad.addEventListener("input", (e) => {
            document.getElementById("val-alert-rad").innerText = e.target.value;
        });

        const __el_btn_cancel_map_settings = document.getElementById("btn-cancel-map-settings"); if (__el_btn_cancel_map_settings) __el_btn_cancel_map_settings.addEventListener("click", () => {
            document.getElementById("modal-map-settings").classList.add("hidden");
        });

        const __el_btn_save_map_settings = document.getElementById("btn-save-map-settings"); if (__el_btn_save_map_settings) __el_btn_save_map_settings.addEventListener("click", async () => {
            const payload = {
                user_id: this.activeUser.id,
                map_type: document.getElementById("setting-map-type").value,
                navigation_preference: document.getElementById("setting-nav-pref").value,
                notification_radius: parseInt(document.getElementById("setting-notif-rad").value),
                emergency_alert_radius: parseInt(document.getElementById("setting-alert-rad").value),
                live_location: document.getElementById("setting-live-location").checked ? 1 : 0,
                gps_enabled: document.getElementById("setting-gps-enabled").checked ? 1 : 0,
                real_time_tracking: document.getElementById("setting-real-time-tracking").checked ? 1 : 0,
                show_traffic: document.getElementById("setting-show-traffic").checked ? 1 : 0,
                show_disaster_zones: document.getElementById("setting-show-disaster").checked ? 1 : 0,
                show_evacuation_centers: document.getElementById("setting-show-evacuation").checked ? 1 : 0,
                show_barangay_boundaries: document.getElementById("setting-show-boundaries").checked ? 1 : 0,
                auto_refresh: document.getElementById("setting-auto-refresh").checked ? 1 : 0,
                dark_mode: document.getElementById("setting-dark-mode").checked ? 1 : 0
            };
            try {
                await fetch(`${SERVER_URL}/api/user/map-settings`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                alert("Map settings saved.");
                document.getElementById("modal-map-settings").classList.add("hidden");
            } catch (e) { alert("Failed to save settings."); }
        });

        // Duplicate passcode listeners removed to prevent double firing        // Edit Profile
        const __el_btn_open_edit_profile = document.getElementById("btn-open-edit-profile"); if (__el_btn_open_edit_profile) __el_btn_open_edit_profile.addEventListener("click", () => {
            document.getElementById("modal-edit-profile").classList.remove("hidden");
            document.getElementById("edit-profile-firstname").value = this.activeUser.first_name || '';
            document.getElementById("edit-profile-middlename").value = this.activeUser.middle_name || '';
            document.getElementById("edit-profile-lastname").value = this.activeUser.last_name || '';
            document.getElementById("edit-profile-suffix").value = this.activeUser.suffix || '';
            document.getElementById("edit-profile-birthdate").value = this.activeUser.birthdate || '';
            document.getElementById("edit-profile-gender").value = this.activeUser.gender || '';
            document.getElementById("edit-profile-address").value = this.activeUser.address || '';
            document.getElementById("edit-profile-email").value = this.activeUser.email || '';
            document.getElementById("edit-profile-phone").value = this.activeUser.phone || '';
        });

        const __el_btn_cancel_edit_profile = document.getElementById("btn-cancel-edit-profile"); if (__el_btn_cancel_edit_profile) __el_btn_cancel_edit_profile.addEventListener("click", () => {
            document.getElementById("modal-edit-profile").classList.add("hidden");
        });

        const __el_btn_save_edit_profile = document.getElementById("btn-save-edit-profile"); if (__el_btn_save_edit_profile) __el_btn_save_edit_profile.addEventListener("click", async () => {
            const first = document.getElementById("edit-profile-firstname").value.trim();
            const last = document.getElementById("edit-profile-lastname").value.trim();
            const email = document.getElementById("edit-profile-email").value.trim();
            const phone = document.getElementById("edit-profile-phone").value.trim();

            if (!first || !last) return alert("First and Last name are required.");
            if (!email && !phone) return alert("Email or Phone number is required.");

            const payload = {
                id: this.activeUser.id,
                name: `${first} ${last}`,
                first_name: first,
                middle_name: document.getElementById("edit-profile-middlename").value.trim(),
                last_name: last,
                suffix: document.getElementById("edit-profile-suffix").value.trim(),
                birthdate: document.getElementById("edit-profile-birthdate").value,
                gender: document.getElementById("edit-profile-gender").value,
                address: document.getElementById("edit-profile-address").value.trim(),
                email: email,
                phone: phone,
                profile_image: this.activeUser.profile_image
            };

            try {
                const res = await fetch(`${SERVER_URL}/api/user/profile`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    alert("Profile updated successfully!");
                    document.getElementById("modal-edit-profile").classList.add("hidden");
                    this.activeUser = data.user;
                    if (localStorage.getItem("alerto-token")) {
                        localStorage.setItem("alerto-user", JSON.stringify(data.user));
                    } else if (sessionStorage.getItem("alerto-token")) {
                        sessionStorage.setItem("alerto-user", JSON.stringify(data.user));
                    }
                    this.syncProfileUI();
                } else {
                    alert(data.error || "Update failed.");
                }
            } catch (e) { alert("Network error."); }
        });

        // Feedback
        const __el_btn_menu_feedback = document.getElementById("btn-menu-feedback"); if (__el_btn_menu_feedback) __el_btn_menu_feedback.addEventListener("click", () => {
            document.getElementById("modal-feedback").classList.remove("hidden");
            document.getElementById("feedback-subject").value = "";
            document.getElementById("feedback-message").value = "";
            document.getElementById("feedback-media-preview").style.display = "none";
            document.getElementById("feedback-media-upload").value = "";
        });

        const __el_btn_cancel_feedback = document.getElementById("btn-cancel-feedback"); if (__el_btn_cancel_feedback) __el_btn_cancel_feedback.addEventListener("click", () => {
            document.getElementById("modal-feedback").classList.add("hidden");
        });

        const __el_btn_feedback_screenshot = document.getElementById("btn-feedback-screenshot"); if (__el_btn_feedback_screenshot) __el_btn_feedback_screenshot.addEventListener("click", () => {
            document.getElementById("feedback-media-upload").click();
        });

        const __el_feedback_media_upload = document.getElementById("feedback-media-upload"); if (__el_feedback_media_upload) __el_feedback_media_upload.addEventListener("change", (e) => {
            const file = e.target.files[0];
            if (file) {
                if (file.size > 5 * 1024 * 1024) return alert("File size must be less than 5MB");
                const reader = new FileReader();
                reader.onload = (ev) => {
                    document.getElementById("feedback-media-preview").src = ev.target.result;
                    document.getElementById("feedback-media-preview").style.display = "block";
                };
                reader.readAsDataURL(file);
            }
        });

        const __el_btn_save_feedback = document.getElementById("btn-save-feedback"); if (__el_btn_save_feedback) __el_btn_save_feedback.addEventListener("click", async () => {
            const subject = document.getElementById("feedback-subject").value.trim();
            const message = document.getElementById("feedback-message").value.trim();
            const category = document.getElementById("feedback-category").value;
            const imgEl = document.getElementById("feedback-media-preview");
            const media_path = imgEl.style.display !== "none" ? imgEl.src : null;

            if (!subject || !message) return alert("Subject and Message are required.");

            try {
                const res = await fetch(`${SERVER_URL}/api/feedback`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ user_id: this.activeUser.id, subject, category, message, media_path })
                });
                if (res.ok) {
                    alert("Feedback submitted successfully!");
                    document.getElementById("modal-feedback").classList.add("hidden");
                } else {
                    alert("Failed to submit feedback.");
                }
            } catch (e) { alert("Network error."); }
        });

        // Profile Picture Upload & Crop
        let cropper = null;
        const __el_btn_edit_avatar = document.getElementById("btn-edit-avatar"); if (__el_btn_edit_avatar) __el_btn_edit_avatar.addEventListener("click", () => {
            document.getElementById("profile-image-upload").click();
        });

        const __el_profile_image_upload = document.getElementById("profile-image-upload"); if (__el_profile_image_upload) __el_profile_image_upload.addEventListener("change", (e) => {
            const file = e.target.files[0];
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) return alert("File size must be less than 5MB");

            const reader = new FileReader();
            reader.onload = (ev) => {
                document.getElementById("modal-image-crop").classList.remove("hidden");
                const image = document.getElementById("cropper-image");
                image.src = ev.target.result;

                if (cropper) cropper.destroy();
                // Ensure the modal is visible before initializing cropper so it calculates dimensions correctly
                setTimeout(() => {
                    if (window.Cropper) {
                        cropper = new Cropper(image, {
                            aspectRatio: 1,
                            viewMode: 1
                        });
                    } else {
                        alert("Image cropping library not loaded yet.");
                        document.getElementById("modal-image-crop").classList.add("hidden");
                    }
                }, 100);
            };
            reader.readAsDataURL(file);
            e.target.value = "";
        });

        const __el_btn_cancel_crop = document.getElementById("btn-cancel-crop"); if (__el_btn_cancel_crop) __el_btn_cancel_crop.addEventListener("click", () => {
            document.getElementById("modal-image-crop").classList.add("hidden");
            if (cropper) cropper.destroy();
            cropper = null;
        });

        const __el_btn_crop_zoom_in = document.getElementById("btn-crop-zoom-in"); if (__el_btn_crop_zoom_in) __el_btn_crop_zoom_in.addEventListener("click", () => cropper && cropper.zoom(0.1));
        const __el_btn_crop_zoom_out = document.getElementById("btn-crop-zoom-out"); if (__el_btn_crop_zoom_out) __el_btn_crop_zoom_out.addEventListener("click", () => cropper && cropper.zoom(-0.1));
        const __el_btn_crop_rotate_left = document.getElementById("btn-crop-rotate-left"); if (__el_btn_crop_rotate_left) __el_btn_crop_rotate_left.addEventListener("click", () => cropper && cropper.rotate(-90));
        const __el_btn_crop_rotate_right = document.getElementById("btn-crop-rotate-right"); if (__el_btn_crop_rotate_right) __el_btn_crop_rotate_right.addEventListener("click", () => cropper && cropper.rotate(90));

        const __el_btn_save_crop = document.getElementById("btn-save-crop"); if (__el_btn_save_crop) __el_btn_save_crop.addEventListener("click", () => {
            if (!cropper) return;
            const canvas = cropper.getCroppedCanvas({ width: 400, height: 400 });

            canvas.toBlob(async (blob) => {
                const formData = new FormData();
                formData.append('id', this.activeUser.id);
                formData.append('profile_image', blob, 'avatar.jpg');

                try {
                    const res = await fetch(`${SERVER_URL}/api/user/profile-picture`, {
                        method: 'POST',
                        body: formData
                    });
                    const data = await res.json();
                    if (res.ok && data.success) {
                        alert("Profile picture updated!");
                        document.getElementById("modal-image-crop").classList.add("hidden");
                        cropper.destroy();
                        cropper = null;
                        
                        this.activeUser.profile_image = data.imageUrl;
                        if (localStorage.getItem("alerto-token")) {
                            localStorage.setItem("alerto-user", JSON.stringify(this.activeUser));
                        } else if (sessionStorage.getItem("alerto-token")) {
                            sessionStorage.setItem("alerto-user", JSON.stringify(this.activeUser));
                        }
                        this.syncProfileUI();
                    } else {
                        alert(data.error || "Failed to upload picture.");
                    }
                } catch (e) { alert("Network error."); }
            }, "image/jpeg", 0.9);
        });
    }

    async fetchWeatherStatus() {
        try {
            const res = await fetch(`${SERVER_URL}/api/weather-status`);
            const data = await res.json();
            if (data.success && data.weather) {
                this.renderWeatherStatus(data.weather);
            }
        } catch (e) {
            console.warn("Could not fetch current weather status:", e);
        }
    }

    initWeatherControls() {
        const banner = document.getElementById("persistent-weather-banner");
        const minBtn = document.getElementById("weather-minimize-btn");
        const expBtn = document.getElementById("weather-expand-btn");
        const miniStrip = document.getElementById("weather-minimized-strip");
        const headerBtn = document.getElementById("header-weather-widget-btn");

        if (headerBtn) {
            headerBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                this.setWeatherMinimized(!this.isWeatherMinimized);
            });
        }

        if (minBtn) {
            minBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                this.setWeatherMinimized(true);
            });
        }

        if (expBtn) {
            expBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                this.setWeatherMinimized(false);
            });
        }

        if (miniStrip) {
            miniStrip.addEventListener("click", (e) => {
                this.setWeatherMinimized(false);
            });
        }

        // Render initial default animated weather icons
        const headerIconBox = document.getElementById("header-weather-mini-icon");
        const iconBox = document.getElementById("weather-banner-icon-box");
        const miniIconBox = document.getElementById("weather-mini-icon-box");
        const defaultSvg = this.getWeatherAnimatedSvg('NORMAL');
        if (headerIconBox && !headerIconBox.innerHTML.trim()) headerIconBox.innerHTML = defaultSvg;
        if (iconBox && !iconBox.innerHTML.trim()) iconBox.innerHTML = defaultSvg;
        if (miniIconBox && !miniIconBox.innerHTML.trim()) miniIconBox.innerHTML = defaultSvg;

        window.addEventListener("resize", () => this.syncWeatherBannerPosition());
        const homeState = document.getElementById("state-homepage");
        const headerEl = document.querySelector(".app-header-home");
        const logoArea = document.querySelector(".brand-logo-area");
        if (typeof ResizeObserver !== "undefined") {
            this._weatherPosObserver = new ResizeObserver(() => this.syncWeatherBannerPosition());
            if (homeState) this._weatherPosObserver.observe(homeState);
            if (headerEl) this._weatherPosObserver.observe(headerEl);
            if (logoArea) this._weatherPosObserver.observe(logoArea);
            if (banner) this._weatherPosObserver.observe(banner);
        }
        this.applyWeatherMinimizedState();
        requestAnimationFrame(() => this.syncWeatherBannerPosition());
    }

    syncWeatherBannerPosition() {
        const banner = document.getElementById("persistent-weather-banner");
        const headerEl = document.querySelector(".app-header-home");
        const logoArea = document.querySelector(".brand-logo-area");
        const homeState = document.getElementById("state-homepage");
        if (!banner || !headerEl || !logoArea) return;

        const headerRect = headerEl.getBoundingClientRect();
        const logoRect = logoArea.getBoundingClientRect();
        if (!headerRect.width || !logoRect.width) return;

        const anchorLeft = Math.max(120, Math.round((logoRect.right - headerRect.left) + 10));
        banner.style.setProperty("--weather-anchor-left", `${anchorLeft}px`);
        if (homeState && headerRect.height > 0) {
            homeState.style.setProperty("--header-home-height", `${Math.ceil(headerRect.height)}px`);
        }
    }

    setWeatherMinimized(minimized) {
        this.isWeatherMinimized = Boolean(minimized);
        try {
            localStorage.setItem("alerto_weather_minimized", this.isWeatherMinimized ? "true" : "false");
        } catch (_) {}
        this.applyWeatherMinimizedState();
    }

    applyWeatherMinimizedState() {
        const banner = document.getElementById("persistent-weather-banner");
        const headerBtn = document.getElementById("header-weather-widget-btn");
        this.syncWeatherBannerPosition();
        if (this.isWeatherMinimized) {
            if (banner) {
                banner.classList.remove("is-expanded");
                banner.classList.add("is-minimized");
            }
            if (headerBtn) {
                headerBtn.classList.add("is-minimized");
                headerBtn.classList.remove("is-expanded");
                headerBtn.setAttribute("title", "Pozorrubio Weather Advisory • Click to expand");
            }
        } else {
            if (banner) {
                banner.classList.remove("is-minimized");
                banner.classList.add("is-expanded");
            }
            if (headerBtn) {
                headerBtn.classList.remove("is-minimized");
                headerBtn.classList.add("is-expanded");
                headerBtn.setAttribute("title", "Pozorrubio Weather Advisory • Click to collapse");
            }
        }
        requestAnimationFrame(() => this.syncWeatherBannerPosition());
    }

    getWeatherAnimatedSvg(status) {
        if (status === 'WARNING') {
            return `
                <svg class="weather-svg-animated warning-cloud-anim" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="Weather Warning - Cloud, Rain and Warning Pulse">
                    <defs>
                        <linearGradient id="alerto-cloud-grad" x1="10%" y1="0%" x2="90%" y2="100%">
                            <stop offset="0%" stop-color="#93C5FD"/>
                            <stop offset="50%" stop-color="#3B82F6"/>
                            <stop offset="100%" stop-color="#1D4ED8"/>
                        </linearGradient>
                        <linearGradient id="alerto-rain-grad" x1="0%" y1="0%" x2="0%" y2="100%">
                            <stop offset="0%" stop-color="#BAE6FD" stop-opacity="0.3"/>
                            <stop offset="100%" stop-color="#38BDF8" stop-opacity="1"/>
                        </linearGradient>
                        <radialGradient id="alerto-warn-glow" cx="50%" cy="50%" r="50%">
                            <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.8"/>
                            <stop offset="100%" stop-color="#F59E0B" stop-opacity="0"/>
                        </radialGradient>
                    </defs>
                    <circle class="warning-ambient-pulse" cx="46" cy="22" r="14" fill="url(#alerto-warn-glow)"/>
                    <g class="cloud-floating">
                        <path d="M19 43C14.58 43 11 39.42 11 35C11 30.95 14.02 27.6 18.01 27.08C19.42 20.3 25.35 15.2 32.5 15.2C40.4 15.2 46.95 21.18 47.9 28.98C51.48 29.74 54.1 32.88 54.1 36.65C54.1 40.98 50.58 44.5 46.25 44.5L19 43Z" fill="url(#alerto-cloud-grad)"/>
                        <path d="M22 26.5C26 19.5 37 19.5 43 25" stroke="#DBEAFE" stroke-width="2.5" stroke-linecap="round" stroke-opacity="0.65"/>
                    </g>
                    <line class="raindrop raindrop-1" x1="22" y1="46" x2="19" y2="55" stroke="url(#alerto-rain-grad)" stroke-width="3" stroke-linecap="round"/>
                    <line class="raindrop raindrop-2" x1="32" y1="47" x2="29" y2="57" stroke="url(#alerto-rain-grad)" stroke-width="3.2" stroke-linecap="round"/>
                    <line class="raindrop raindrop-3" x1="42" y1="46" x2="39" y2="55" stroke="url(#alerto-rain-grad)" stroke-width="3" stroke-linecap="round"/>
                    <g class="warning-badge-pulse">
                        <circle cx="48" cy="20" r="9" fill="#F59E0B" stroke="#FFFFFF" stroke-width="2.2"/>
                        <line x1="48" y1="15" x2="48" y2="21" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round"/>
                        <circle cx="48" cy="25" r="1.4" fill="#FFFFFF"/>
                    </g>
                </svg>`;
        } else if (status === 'EXTREME') {
            return `
                <svg class="weather-svg-animated extreme-alert-anim" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="Extreme Weather - Disaster Warning Triangle and Lightning">
                    <defs>
                        <linearGradient id="alerto-extreme-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stop-color="#EF4444"/>
                            <stop offset="60%" stop-color="#DC2626"/>
                            <stop offset="100%" stop-color="#991B1B"/>
                        </linearGradient>
                        <linearGradient id="alerto-bolt-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stop-color="#FFF59D"/>
                            <stop offset="50%" stop-color="#FACC15"/>
                            <stop offset="100%" stop-color="#EAB308"/>
                        </linearGradient>
                        <radialGradient id="alerto-radar-glow" cx="50%" cy="50%" r="50%">
                            <stop offset="0%" stop-color="#EF4444" stop-opacity="0.7"/>
                            <stop offset="100%" stop-color="#EF4444" stop-opacity="0"/>
                        </radialGradient>
                    </defs>
                    <circle class="extreme-radar-ping" cx="32" cy="33" r="26" fill="url(#alerto-radar-glow)"/>
                    <g class="alert-triangle-pulse">
                        <path d="M32 6.5L58.5 50.5C59.9 52.9 58.2 56 55.4 56H8.6C5.8 56 4.1 52.9 5.5 50.5L32 6.5Z" fill="url(#alerto-extreme-grad)" stroke="#FFFFFF" stroke-width="2.8" stroke-linejoin="round"/>
                        <path d="M32 11L54 48H10L32 11Z" stroke="#7F1D1D" stroke-width="1.2" stroke-opacity="0.4" fill="none"/>
                    </g>
                    <path class="lightning-flash-spark" d="M34 16L24 33H33L29 48L42 30H33L37 16H34Z" fill="url(#alerto-bolt-grad)" stroke="#FFFFFF" stroke-width="1.2" stroke-linejoin="round"/>
                </svg>`;
        }
        // Default: NORMAL (Radiant 3D Golden Sun with rotating beams and warm corona)
        return `
            <svg class="weather-svg-animated sun-anim" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="Normal Weather - Radiant Sun">
                <defs>
                    <radialGradient id="alerto-sun-core" cx="35%" cy="35%" r="65%">
                        <stop offset="0%" stop-color="#FFF275"/>
                        <stop offset="45%" stop-color="#FFAA00"/>
                        <stop offset="100%" stop-color="#FF6B00"/>
                    </radialGradient>
                    <linearGradient id="alerto-sun-ray" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stop-color="#FFE066"/>
                        <stop offset="100%" stop-color="#FF8C00"/>
                    </linearGradient>
                    <radialGradient id="alerto-sun-glow" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stop-color="#FFB703" stop-opacity="0.6"/>
                        <stop offset="70%" stop-color="#FB8500" stop-opacity="0.15"/>
                        <stop offset="100%" stop-color="#FB8500" stop-opacity="0"/>
                    </radialGradient>
                </defs>
                <circle class="sun-ambient-glow" cx="32" cy="32" r="24" fill="url(#alerto-sun-glow)"/>
                <g class="sun-rays-group">
                    <rect x="30" y="4" width="4" height="9" rx="2" fill="url(#alerto-sun-ray)"/>
                    <rect x="30" y="51" width="4" height="9" rx="2" fill="url(#alerto-sun-ray)"/>
                    <rect x="4" y="30" width="9" height="4" rx="2" fill="url(#alerto-sun-ray)"/>
                    <rect x="51" y="30" width="9" height="4" rx="2" fill="url(#alerto-sun-ray)"/>
                    <rect x="12" y="12" width="4" height="8" rx="2" transform="rotate(-45 14 16)" fill="url(#alerto-sun-ray)"/>
                    <rect x="44" y="44" width="4" height="8" rx="2" transform="rotate(-45 46 48)" fill="url(#alerto-sun-ray)"/>
                    <rect x="44" y="12" width="4" height="8" rx="2" transform="rotate(45 46 16)" fill="url(#alerto-sun-ray)"/>
                    <rect x="12" y="44" width="4" height="8" rx="2" transform="rotate(45 14 48)" fill="url(#alerto-sun-ray)"/>
                </g>
                <circle class="sun-core-pulse" cx="32" cy="32" r="14.5" fill="url(#alerto-sun-core)"/>
                <ellipse class="sun-specular" cx="28" cy="27" rx="4.5" ry="3" fill="#FFFFFF" fill-opacity="0.45" transform="rotate(-25 28 27)"/>
                <circle class="sun-sparkle sun-sparkle-1" cx="49" cy="18" r="1.5" fill="#FFF7B2"/>
                <circle class="sun-sparkle sun-sparkle-2" cx="15" cy="46" r="1.2" fill="#FFF7B2"/>
            </svg>`;
    }

    formatWeatherTimestamp(weather) {
        if (!weather) return "Updated: Today • MDRRMO Command Center";
        let dateObj = null;
        if (weather.updated_at_iso) {
            dateObj = new Date(weather.updated_at_iso);
        } else if (weather.updated_at) {
            dateObj = new Date(weather.updated_at);
        }
        if (dateObj && !isNaN(dateObj.getTime())) {
            const timeStr = dateObj.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
            const dateStr = dateObj.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
            const updater = weather.updated_by_name || 'MDRRMO Command Center';
            return `Updated: ${dateStr}, ${timeStr} • ${updater}`;
        }
        return `Updated: Today • MDRRMO Command Center`;
    }

    renderWeatherStatus(weather) {
        if (!weather) return;
        const banner = document.getElementById("persistent-weather-banner");
        const titleEl = document.getElementById("weather-banner-title");
        const miniTitleEl = document.getElementById("weather-mini-title");
        const msgEl = document.getElementById("weather-banner-message");
        const iconBox = document.getElementById("weather-banner-icon-box");
        const miniIconBox = document.getElementById("weather-mini-icon-box");
        const headerIconBox = document.getElementById("header-weather-mini-icon");
        const headerBtn = document.getElementById("header-weather-widget-btn");
        const badgeEl = document.getElementById("weather-banner-badge");
        const miniBadgeEl = document.getElementById("weather-mini-badge");
        const timestampEl = document.getElementById("weather-banner-timestamp");

        const status = (weather.status || 'NORMAL').toUpperCase();
        
        // Preserve current minimized / expanded state
        const isMin = this.isWeatherMinimized;
        if (banner) {
            banner.className = `persistent-weather-banner ${isMin ? 'is-minimized' : 'is-expanded'}`;
        }

        const animatedSvg = this.getWeatherAnimatedSvg(status);
        if (iconBox) iconBox.innerHTML = animatedSvg;
        if (miniIconBox) miniIconBox.innerHTML = animatedSvg;
        if (headerIconBox) headerIconBox.innerHTML = animatedSvg;

        if (headerBtn) {
            headerBtn.className = `header-weather-widget-btn status-${status.toLowerCase()} ${isMin ? 'is-minimized' : 'is-expanded'}`;
        }

        if (timestampEl) {
            timestampEl.textContent = this.formatWeatherTimestamp(weather);
        }

        if (status === 'NORMAL') {
            if (banner) banner.classList.add("status-normal");
            if (titleEl) titleEl.textContent = "NORMAL WEATHER";
            if (miniTitleEl) miniTitleEl.textContent = "NORMAL WEATHER";
            if (msgEl) msgEl.textContent = weather.message || "Current weather conditions are normal. Continue monitoring official announcements.";
            if (badgeEl) badgeEl.textContent = "POZORRUBIO WEATHER";
            if (miniBadgeEl) miniBadgeEl.textContent = "MDRRMO";
        } else if (status === 'WARNING') {
            if (banner) banner.classList.add("status-warning");
            if (titleEl) titleEl.textContent = "WEATHER WARNING";
            if (miniTitleEl) miniTitleEl.textContent = "WEATHER WARNING";
            if (msgEl) msgEl.textContent = weather.message || "Weather warning is currently in effect in Pozorrubio. Please stay alert and take necessary precautions.";
            if (badgeEl) badgeEl.textContent = "WEATHER WARNING";
            if (miniBadgeEl) miniBadgeEl.textContent = "WARNING";
        } else if (status === 'EXTREME') {
            if (banner) banner.classList.add("status-extreme");
            if (titleEl) titleEl.textContent = "EXTREME WEATHER WARNING";
            if (miniTitleEl) miniTitleEl.textContent = "EXTREME WEATHER WARNING";
            if (msgEl) msgEl.textContent = weather.message || "Extreme weather warning is currently in effect in Pozorrubio. Stay safe and follow official instructions from the MDRRMO.";
            if (badgeEl) badgeEl.textContent = "CRITICAL ADVISORY";
            if (miniBadgeEl) miniBadgeEl.textContent = "EXTREME";
        }
        this.syncWeatherBannerPosition();
    }

    initSocket() {
        this.socket = io(SERVER_URL);

        this.socket.on('connect', () => {
            console.log("WebSocket connected successfully");
            this.syncOfflineQueue();
            this.fetchWeatherStatus();
            this.registerCitizenBarangayRoom();
        });

        this.socket.on('weather-status-updated', (data) => {
            this.renderWeatherStatus(data);
        });

        this.socket.on('init-state', (db) => {
            if (db && db.responders) {
                this.responders = db.responders;
                this.updateRespondersOnMap();
            }
            if (db && Array.isArray(db.flood_zones)) {
                this.flood_zones = db.flood_zones.filter(z => !['deleted', 'subsided', 'rejected', 'resolved'].includes(String(z.status || 'active').toLowerCase()));
                this.updateFloodZonesOnMap();
            }
        });

        this.socket.on('flood-zone-updated', (data) => {
            if (data && Array.isArray(data.flood_zones)) {
                this.flood_zones = data.flood_zones.filter(z => !['deleted', 'subsided', 'rejected', 'resolved'].includes(String(z.status || 'active').toLowerCase()));
            } else if (data && data.floodZone) {
                if (!this.flood_zones) this.flood_zones = [];
                const idx = this.flood_zones.findIndex(z => z.id === data.floodZone.id);
                if (idx !== -1) this.flood_zones[idx] = data.floodZone;
                else this.flood_zones.unshift(data.floodZone);
            }
            this.updateFloodZonesOnMap();
        });

        this.socket.on('barangay-flood-alert', (data) => {
            if (!data) return;
            const zone = data.floodZone || null;
            if (zone) {
                if (!this.flood_zones) this.flood_zones = [];
                const idx = this.flood_zones.findIndex(z => z.id === zone.id);
                if (idx !== -1) this.flood_zones[idx] = zone;
                else this.flood_zones.unshift(zone);
                const matchesUser = this.isTargetBarangayMatch(zone.barangay || data.barangay);
                this.updateFloodZonesOnMap(matchesUser ? zone.id : null);
            }
            if (data.notification) {
                this.handleIncomingBarangayNotification(data.notification, zone);
            } else if (zone) {
                this.handleIncomingBarangayNotification({
                    id: `BN-FLOOD-${zone.id}`,
                    barangay: zone.barangay,
                    title: `🌊 FLOOD ALERT: Barangay ${zone.barangay}`,
                    message: `May baha sa ${zone.location_label || 'Barangay ' + zone.barangay}. ${zone.description || 'Tingnan ang mapa para sa eksaktong lokasyon.'}`,
                    severity: zone.severity || 'high',
                    created_at: zone.created_at || Date.now()
                }, zone);
            }
        });

        this.socket.on('barangay-community-notification', (notif) => {
            if (!notif || !notif.barangay) return;
            const linkedZone = (this.flood_zones || []).find(z => z.id === notif.flood_zone_id) || null;
            this.handleIncomingBarangayNotification(notif, linkedZone);
        });

        this.socket.on('responder-updated', (responder) => {
            const idx = this.responders.findIndex(r => r.id === responder.id);
            if (idx !== -1) {
                this.responders[idx] = responder;
            } else {
                this.responders.push(responder);
            }
            this.updateRespondersOnMap();
        });

        this.socket.on('disconnect', () => {
            console.log("WebSocket disconnected");
        });

        this.socket.on('broadcast-advisory', (data) => {
            this.receiveBroadcastAlert(data);
        });

        this.socket.on('chat-message-receive', (msg) => {
            if (this.activeIncident && String(this.activeIncident.id) === String(msg.incident_id)) {
                if (msg.client_message_id && this.seenMessageIds && this.seenMessageIds.has(String(msg.client_message_id))) {
                    if (msg.id) this.seenMessageIds.add(String(msg.id));
                    return;
                }
                if (msg.id && this.seenMessageIds && this.seenMessageIds.has(String(msg.id))) return;
                if (msg.id && this.seenMessageIds) this.seenMessageIds.add(String(msg.id));
                if (msg.client_message_id && this.seenMessageIds) this.seenMessageIds.add(String(msg.client_message_id));

                const contentUpper = (msg.message_content || '').toUpperCase();
                if (contentUpper.startsWith('SELECTED EMERGENCY:') || contentUpper.startsWith('SELECTED CATEGORY:')) {
                    const existingBubbles = this.dynamicChatFeed ? this.dynamicChatFeed.querySelectorAll('.chat-message-bubble') : [];
                    let alreadyHasCatBubble = false;
                    for (let b of existingBubbles) {
                        if (b.textContent && (b.textContent.toUpperCase().includes('SELECTED EMERGENCY:') || b.textContent.toUpperCase().includes('SELECTED CATEGORY:'))) {
                            alreadyHasCatBubble = true;
                            break;
                        }
                    }
                    if (alreadyHasCatBubble) return;
                }

                const isMe = this.activeUser && (String(msg.sender_id) === String(this.activeUser.id) || String(msg.sender_id) === String(this.activeIncident?.reporterId));
                let senderName = 'Citizen';
                let bubbleClass = 'incoming-bubble';

                if (isMe) {
                    senderName = 'You';
                    bubbleClass = 'outgoing-bubble';
                } else if (msg.sender_role === 'Command Center' || msg.sender_role === 'ADMIN' || msg.sender_id === 'ADMIN') {
                    senderName = 'Command Center';
                    bubbleClass = 'incoming-bubble';
                } else if (msg.sender_role && String(msg.sender_role).startsWith('Barangay')) {
                    senderName = msg.sender_role;
                    bubbleClass = 'incoming-bubble';
                } else if (msg.sender_role === 'Citizen App') {
                    senderName = 'Citizen';
                    bubbleClass = 'incoming-bubble';
                } else {
                    senderName = msg.sender_role || 'Command Center';
                    bubbleClass = 'incoming-bubble';
                }

                if (msg.message_type === 'text' && msg.message_content) {
                    this.appendChatMessage(senderName, msg.message_content, bubbleClass, msg.timestamp, msg.sender_profile_image, msg.sender_gender);
                } else if ((msg.message_type === 'image' || msg.message_type === 'video') && msg.media_url) {
                    const mediaSrc = msg.media_url.startsWith('http') ? msg.media_url : `${SERVER_URL}${msg.media_url}`;
                    const attObj = {
                        type: msg.message_type,
                        data: mediaSrc
                    };
                    this.appendMediaMessageBubble(attObj, senderName, bubbleClass, msg.timestamp, msg.sender_profile_image, msg.sender_gender);
                }
            }
        });

        this.socket.on('incident-updated', (incident) => {
            if (this.activeIncident && this.activeIncident.id === incident.id) {
                this.activeIncident = incident;
                this.syncActiveIncidentStatus();
            }
            // Auto-refresh history if modal is active
            const modalHistory = document.getElementById("modal-history");
            if (modalHistory && !modalHistory.classList.contains("hidden")) {
                this.loadHistory();
            }
        });

        this.socket.on('responder-updated', (responder) => {
            if (this.activeIncident && this.activeIncident.assignedUnit === responder.id) {
                this.syncResponderStatus(responder);
            }
        });

        this.socket.on('profile-updated', (user) => {
            if (this.activeUser && this.activeUser.id === user.id) {
                // If it contains more than just ID, it's a full update
                if (user.name) {
                    this.activeUser = user;
                    if (sessionStorage.getItem('alerto-user')) {
                        sessionStorage.setItem("alerto-user", JSON.stringify(this.activeUser)); // sync local copy
                    } else {
                        localStorage.setItem("alerto-user", JSON.stringify(this.activeUser)); // sync local copy
                    }

                    // Sync UI
                    this.syncProfileUI();
                }
            }
        });

        // Listen for remote call status updates from command center dashboard
        this.socket.on('call-status-updated', (data) => {
            const myName = this.activeUser ? this.activeUser.name : "Carlo Nimer";
            if (data.reporter === myName && this.isCallActive) {
                if (data.status === 'connected') {
                    this.establishCallConnection();
                } else if (data.status === 'ended') {
                    this.endCall(false);
                }
            }
        });
    }

    initNetworkMonitoring() {
        window.addEventListener('online', () => {
            this.isOnline = true;
            this.syncOfflineQueue();
        });

        window.addEventListener('offline', () => {
            this.isOnline = false;
        });
    }

    async checkSession() {
        let token = localStorage.getItem("alerto-token");
        let userStr = localStorage.getItem("alerto-user");
        let isSessionStorage = false;

        if (!token) {
            token = sessionStorage.getItem("alerto-token");
            userStr = sessionStorage.getItem("alerto-user");
            isSessionStorage = true;
        }

        if (token && userStr) {
            try {
                const res = await fetch(`${SERVER_URL}/api/auth/validate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token })
                });

                const data = await res.json();
                if (res.ok && data.valid) {
                    this.activeUser = data.user;
                    if (isSessionStorage) {
                        sessionStorage.setItem("alerto-user", JSON.stringify(this.activeUser)); // sync local copy
                    } else {
                        localStorage.setItem("alerto-user", JSON.stringify(this.activeUser)); // sync local copy
                    }

                    this.authView.classList.remove("active");
                    if (this.loadingView) this.loadingView.classList.remove("active");
                    this.appView.classList.add("active");
                    this.logoutBtn.textContent = "LOG OUT";
                    this.logoutBtn.style.backgroundColor = "#ff3b30";
                    this.logoutBtn.style.color = "white";
                    if (this.btnProfile) this.btnProfile.textContent = "PROFILE";

                    this.initHomepageMap();
                    this.refreshGPS(false);
                    this.syncBroadcastsFeed();

                    // Restore active incident state from backend (Single Source of Truth)
                    try {
                        const activeRes = await fetch(`${SERVER_URL}/api/incidents/active/${this.activeUser.id}`);
                        if (activeRes.ok) {
                            const activeData = await activeRes.json();
                            if (activeData.success && activeData.active && activeData.incident) {
                                this.activeIncident = activeData.incident;
                                localStorage.setItem("alerto-active-incident", JSON.stringify(this.activeIncident));
                            } else {
                                this.activeIncident = null;
                                localStorage.removeItem("alerto-active-incident");
                            }
                        }
                    } catch (e) {
                        console.error("Failed to fetch active incident from server, checking local storage", e);
                        const savedIncident = localStorage.getItem("alerto-active-incident");
                        if (savedIncident) {
                            try { this.activeIncident = JSON.parse(savedIncident); } catch (e) {}
                        }
                    }

                    if (this.activeIncident) {
                        try {
                            // Restore UI for ID and time
                            if (this.activeIncident.id && String(this.activeIncident.id) !== "draft") {
                                this.chatIncidentId.textContent = this.activeIncident.id;
                            }

                            const dt = new Date(this.activeIncident.createdAt || Date.now());
                            const timeString = new Intl.DateTimeFormat('en-US', {
                                timeZone: 'Asia/Manila', month: 'short', day: '2-digit', year: 'numeric',
                                hour: '2-digit', minute: '2-digit', hour12: true
                            }).format(dt);
                            this.chatIncidentTime.textContent = timeString;

                            if (this.activeIncident.category && this.activeIncident.category !== 'draft') {
                                this.selectedCategory = this.activeIncident.category;

                                // Only hide the selection grid if the user has ALREADY sent the emergency
                                if (this.activeIncident.has_sent_messages || this.activeIncident.status !== 'draft') {
                                    // User requirement: Do NOT remove or hide the other emergency types.
                                    // Just ensure the grid is shown and styled correctly.
                                    const catGrid = document.querySelector(".emergency-categories-grid");
                                    if (catGrid) {
                                        catGrid.closest(".chat-message-bubble").style.display = "";
                                        catGrid.classList.add("has-selection");
                                    }
                                }
                                
                                // Make sure the previously selected category button looks active
                                const categoryButtons = document.querySelectorAll(".chat-category-btn");
                                categoryButtons.forEach(b => {
                                    if (b.getAttribute("data-cat") === this.selectedCategory) {
                                        b.classList.add("active");
                                    } else {
                                        b.classList.remove("active");
                                    }
                                });
                                const catGrid = document.querySelector(".emergency-categories-grid");
                                if (catGrid) {
                                    if (this.activeIncident && (this.activeIncident.has_sent_messages || this.activeIncident.status !== 'draft')) {
                                        catGrid.classList.add("has-selection");
                                    } else {
                                        catGrid.classList.remove("has-selection");
                                    }
                                }
                            } else {
                                this.selectedCategory = null;
                                const categoryButtons = document.querySelectorAll(".chat-category-btn");
                                categoryButtons.forEach(b => b.classList.remove("active"));
                                const catGrid = document.querySelector(".emergency-categories-grid");
                                if (catGrid) catGrid.classList.remove("has-selection");
                            }

                            this.syncActiveIncidentStatus();
                            await this.restoreChatHistory();
                            
                            if (this.activeIncident.status !== 'draft') {
                                this.appendChatMessage("System", "Emergency session restored.", "incoming-bubble", Date.now());
                            }
                        } catch (e) {
                            console.error("Failed to restore UI for active incident", e);
                        }
                    }

                    // Always force the user to the homepage on reload
                    let lastState = "homepage";
                    this.transitionAppState(lastState);

                    const lastModal = sessionStorage.getItem("alerto-last-modal");
                    if (lastModal === "history") {
                        document.getElementById("modal-history").classList.remove("hidden");
                    }
                } else {
                    throw new Error("Invalid session");
                }
            } catch (e) {
                console.error("Session validation failed:", e);
                // Optimistic offline login
                if (e.name === 'TypeError') {
                    console.log("Offline or server unreachable, using cached session.");
                    this.activeUser = JSON.parse(userStr);
                    this.authView.classList.remove("active");
                    if (this.loadingView) this.loadingView.classList.remove("active");
                    this.appView.classList.add("active");
                    this.logoutBtn.textContent = "LOG OUT";
                    this.logoutBtn.style.backgroundColor = "#ff3b30";
                    this.logoutBtn.style.color = "white";
                    if (this.btnProfile) this.btnProfile.textContent = "PROFILE";

                    this.initHomepageMap();
                    this.refreshGPS(false);
                    this.syncBroadcastsFeed();

                    // Always force the user to the homepage on reload
                    let lastState = "homepage";

                    if (lastState && ["homepage", "home", "chat", "profile"].includes(lastState)) {
                        this.transitionAppState(lastState);
                    } else {
                        this.transitionAppState("homepage");
                    }

                    const lastModal = sessionStorage.getItem("alerto-last-modal");
                    if (lastModal === "history") {
                        document.getElementById("modal-history").classList.remove("hidden");
                    }
                } else {
                    this.clearLocalSession();
                }
            }
        } else {
            this.clearLocalSession();
        }
    }

    clearLocalSession() {
        this.activeUser = null;
        localStorage.removeItem("alerto-token");
        localStorage.removeItem("alerto-user");
        localStorage.removeItem("alerto-last-state");
        sessionStorage.removeItem("alerto-token");
        sessionStorage.removeItem("alerto-user");
        sessionStorage.removeItem("alerto-last-state");
        if (this.btnProfile) this.btnProfile.textContent = "LOGIN";

        // Show login if no session is available and currently loading
        if (this.appView) this.appView.classList.remove("active");
        if (this.loadingView) this.loadingView.classList.remove("active");
        if (this.authView) this.authView.classList.add("active");
        this.switchAuthCard("login");
    }

    handleLogoutToggle(skipConfirm = false) {
        if (!this.activeUser) {
            this.switchAuthCard("login");
            this.appView.classList.remove("active");
            this.authView.classList.add("active");
            return;
        }

        if (!skipConfirm) {
            const conf = confirm("Are you sure you want to log out?");
            if (!conf) return;
        }

        this.clearLocalSession();
        this.logoutBtn.textContent = "LOG IN / REGISTER";
        this.logoutBtn.style.backgroundColor = "#007aff";
        this.logoutBtn.style.color = "white";
        if (this.btnProfile) this.btnProfile.textContent = "LOGIN";

        this.switchAuthCard("login");
        this.appView.classList.remove("active");
        this.authView.classList.add("active");
    }

    switchAuthCard(cardName) {
        this.currentAuthCard = cardName;

        // Clear OTP inputs when switching cards to avoid stale data
        if (this.otpBoxes) this.otpBoxes.forEach(box => box.value = "");
        if (this.forgotOtpBoxes) this.forgotOtpBoxes.forEach(box => box.value = "");

        // Hide all cards
        this.loginCard.classList.add("hidden");
        this.registerCard.classList.add("hidden");
        this.otpCard.classList.add("hidden");
        this.forgotCard.classList.add("hidden");
        this.resetCard.classList.add("hidden");
        if (this.forgotOtpCard) this.forgotOtpCard.classList.add("hidden");

        // Hide dev toast on transitions
        this.devOtpToast.classList.add("hidden");

        if (cardName === "login") {
            this.loginCard.classList.remove("hidden");
        } else if (cardName === "register") {
            this.registerCard.classList.remove("hidden");
            this.registerForm.reset();
            this.validatePasswordStrength("", "register");
            if (this.methodBtns) {
                this.methodBtns.forEach(b => b.classList.remove("active"));
            }
            if (this.groupRegPhone) this.groupRegPhone.classList.add("hidden");
            if (this.groupRegEmail) this.groupRegEmail.classList.add("hidden");
            document.getElementById("register-phone").required = false;
            document.getElementById("register-email").required = false;
            if (this.regMethodError) this.regMethodError.classList.add("hidden");
        } else if (cardName === "otp") {
            this.otpCard.classList.remove("hidden");
            this.otpForm.reset();
            setTimeout(() => this.otpBoxes[0].focus(), 100);
        } else if (cardName === "forgot") {
            this.forgotCard.classList.remove("hidden");
            this.forgotForm.reset();
        } else if (cardName === "forgotOtp") {
            if (this.forgotOtpCard) {
                this.forgotOtpCard.classList.remove("hidden");
                if (this.forgotOtpForm) this.forgotOtpForm.reset();
                setTimeout(() => { if (this.forgotOtpBoxes[0]) this.forgotOtpBoxes[0].focus(); }, 100);
                this.startForgotOtpTimer();
            }
        } else if (cardName === "reset") {
            this.resetCard.classList.remove("hidden");
            this.resetForm.reset();
            this.validatePasswordStrength("", "reset");
        }
    }

    validatePasswordStrength(pw, mode) {
        const rules = {
            length: pw.length >= 8,
            upper: /[A-Z]/.test(pw),
            lower: /[a-z]/.test(pw),
            number: /\d/.test(pw),
            special: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(pw)
        };

        const updateItem = (elem, isValid) => {
            if (elem) {
                if (isValid) {
                    elem.className = "checklist-item text-success";
                    elem.querySelector("i").className = "fa-solid fa-circle-check";
                } else {
                    elem.className = "checklist-item text-danger";
                    elem.querySelector("i").className = "fa-solid fa-circle-xmark";
                }
            }
        };

        if (mode === "register") {
            updateItem(this.chkLength, rules.length);
            updateItem(this.chkUpper, rules.upper);
            updateItem(this.chkLower, rules.lower);
            updateItem(this.chkNumber, rules.number);
            updateItem(this.chkSpecial, rules.special);
        } else {
            const chkResetLength = document.getElementById("chk-reset-length");
            const chkResetUpper = document.getElementById("chk-reset-upper");
            const chkResetLower = document.getElementById("chk-reset-lower");
            const chkResetNumber = document.getElementById("chk-reset-number");
            const chkResetSpecial = document.getElementById("chk-reset-special");

            updateItem(chkResetLength, rules.length);
            updateItem(chkResetUpper, rules.upper);
            updateItem(chkResetLower, rules.lower);
            updateItem(chkResetNumber, rules.number);
            updateItem(chkResetSpecial, rules.special);
        }

        return Object.values(rules).every(v => v);
    }

    async handleLoginSubmit() {
        const loginId = document.getElementById("login-id").value.trim();
        const password = document.getElementById("login-password").value;
        const rememberMe = document.getElementById("remember-me").checked;

        if (!loginId || !password) {
            alert("Please fill in all credentials.");
            return;
        }

        const loginBtn = document.getElementById("btn-login-submit");
        if (loginBtn.disabled) return;
        const originalText = loginBtn.innerHTML;
        loginBtn.disabled = true;
        loginBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Authenticating...';

        try {
            const res = await fetch(`${SERVER_URL}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ loginId, password })
            });

            const data = await res.json();
            if (!res.ok) {
                alert(data.error || "Authentication failed.");
                return;
            }

            if (data.otpRequired) {
                this.otpSession = {
                    target: data.target,
                    type: 'login',
                    rememberMe
                };

                this.switchAuthCard("otp");
                this.otpTargetLabel.textContent = data.target.includes('@')
                    ? `OTP sent to your email: ${this.maskContact(data.target)}`
                    : `OTP sent via SMS: ${this.maskContact(data.target)}`;

                this.devOtpCode.textContent = data.otpDevVal;
                this.devOtpToast.classList.remove("hidden");
                this.startOtpTimer();
            } else if (data.success && !data.otpRequired && data.token) {
                // Direct login without OTP (for already verified users)
                if (rememberMe) {
                    localStorage.setItem("alerto-token", data.token);
                    localStorage.setItem("alerto-user", JSON.stringify(data.user));
                } else {
                    sessionStorage.setItem("alerto-token", data.token);
                    sessionStorage.setItem("alerto-user", JSON.stringify(data.user));
                }

                this.activeUser = data.user;
                this.logoutBtn.textContent = "LOG OUT";
                this.logoutBtn.style.backgroundColor = "#ff3b30";
                this.logoutBtn.style.color = "white";
                if (this.btnProfile) this.btnProfile.textContent = "PROFILE";

                if (this.devOtpToast) this.devOtpToast.classList.add("hidden");
                this.authView.classList.remove("active");
                this.appView.classList.add("active");

                this.initHomepageMap();
                this.refreshGPS(false);
                this.syncBroadcastsFeed();
            }
        } catch (e) {
            console.error(e);
            alert("Network connection error. Server might be offline.");
        } finally {
            loginBtn.disabled = false;
            loginBtn.innerHTML = originalText;
        }
    }

    maskContact(target) {
        if (!target) return "";
        if (target.includes("@")) {
            const parts = target.split("@");
            if (parts[0].length <= 2) return target;
            return parts[0].substring(0, 2) + "***@" + parts[1];
        } else {
            return target.substring(0, 4) + "****" + target.substring(target.length - 3);
        }
    }

    async handleRegisterSubmit() {
        const activeMethodBtn = document.querySelector(".method-btn.active");
        if (!activeMethodBtn) {
            if (this.regMethodError) this.regMethodError.classList.remove("hidden");
            return;
        }

        const isEmailMode = activeMethodBtn.getAttribute("data-method") === "email";
        const name = document.getElementById("register-name").value.trim();
        const email = isEmailMode ? document.getElementById("register-email").value.trim() : "";
        const phone = !isEmailMode ? document.getElementById("register-phone").value.trim() : "";
        const password = document.getElementById("register-password").value;
        const confirm = document.getElementById("register-confirm").value;

        if (!name) {
            alert("Please enter your full name.");
            return;
        }

        if (isEmailMode) {
            if (!email) {
                alert("Please enter your email address.");
                return;
            }
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(email)) {
                alert("Please enter a valid email address.");
                return;
            }
        } else {
            if (!phone) {
                alert("Please enter your phone number.");
                return;
            }
            const phoneRegex = /^(09|\+639)\d{9}$/;
            if (!phoneRegex.test(phone)) {
                alert("Please enter a valid Philippine mobile number (e.g. 09123456789 or +639123456789).");
                return;
            }
        }

        if (!password) {
            alert("Password is required.");
            return;
        }

        if (!confirm || password !== confirm) {
            alert("Passwords do not match.");
            return;
        }

        if (!this.validatePasswordStrength(password, "register")) {
            alert("Password does not meet the complexity requirements.");
            return;
        }

        const registerBtn = document.getElementById("btn-register-submit");
        if (registerBtn.disabled) return;
        const originalText = registerBtn.innerHTML;
        registerBtn.disabled = true;
        registerBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Registering...';

        try {
            const res = await fetch(`${SERVER_URL}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name,
                    email: isEmailMode ? email : undefined,
                    phone: !isEmailMode ? phone : undefined,
                    password,
                    registrationMethod: isEmailMode ? "email" : "phone"
                })
            });
            const data = await res.json();

            if (!res.ok) {
                alert(data.error || "Registration failed.");
            } else {
                this.otpSession = {
                    target: data.target,
                    type: 'register',
                    rememberMe: true
                };

                this.switchAuthCard("otp");
                this.otpTargetLabel.textContent = data.target.includes('@')
                    ? `OTP sent to email: ${this.maskContact(data.target)}`
                    : `OTP sent via SMS: ${this.maskContact(data.target)}`;

                this.devOtpCode.textContent = data.otpDevVal;
                this.devOtpToast.classList.remove("hidden");
                this.startOtpTimer();
            }
        } catch (e) {
            console.error(e);
            alert("Network connection error.");
        } finally {
            registerBtn.disabled = false;
            registerBtn.innerHTML = originalText;
        }
    }

    async handleOtpSubmit() {
        if (!this.otpSession) return;

        let code = "";
        this.otpBoxes.forEach(box => {
            code += box.value;
        });

        if (code.length < 6) {
            alert("Please enter the complete 6-digit OTP code.");
            return;
        }

        const otpBtn = document.getElementById("btn-otp-submit");
        if (otpBtn.disabled) return;
        const originalText = otpBtn.innerHTML;
        otpBtn.disabled = true;
        otpBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Verifying...';

        try {
            const res = await fetch(`${SERVER_URL}/api/auth/verify-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    target: this.otpSession.target,
                    code,
                    type: this.otpSession.type
                })
            });

            const data = await res.json();
            if (!res.ok) {
                otpBtn.disabled = false;
                otpBtn.innerHTML = originalText;
                alert(data.error || "Verification failed.");
                return;
            }

            if (this.otpSession.type === 'register') {
                alert("Account created successfully. You can now sign in.");
                this.switchAuthCard("login");
                this.otpSession = null;
            } else {
                alert("Verification successful!");

                if (this.otpSession.rememberMe) {
                    localStorage.setItem("alerto-token", data.token);
                    localStorage.setItem("alerto-user", JSON.stringify(data.user));
                } else {
                    sessionStorage.setItem("alerto-token", data.token);
                    sessionStorage.setItem("alerto-user", JSON.stringify(data.user));
                }

                this.activeUser = data.user;
                this.logoutBtn.textContent = "LOG OUT";
                this.logoutBtn.style.backgroundColor = "#ff3b30";
                this.logoutBtn.style.color = "white";
                if (this.btnProfile) this.btnProfile.textContent = "PROFILE";

                if (this.devOtpToast) this.devOtpToast.classList.add("hidden");
                this.authView.classList.remove("active");
                this.appView.classList.add("active");

                this.initHomepageMap();
                this.refreshGPS(false);
                this.syncBroadcastsFeed();
            }
        } catch (e) {
            console.error(e);
            otpBtn.disabled = false;
            otpBtn.innerHTML = originalText;
            alert("Connection error during OTP verification.");
        } finally {
            otpBtn.disabled = false;
            otpBtn.innerHTML = originalText;
        }
    }

    startOtpTimer() {
        clearInterval(this.otpTimerInterval);

        let duration = 300;
        let resendDelay = 60;

        this.btnResendOtp.disabled = true;
        this.btnResendOtp.classList.add("disabled");
        this.btnResendOtp.textContent = `Resend Code (${resendDelay}s)`;

        this.otpTimerInterval = setInterval(() => {
            duration--;
            resendDelay--;

            const mins = Math.floor(duration / 60);
            const secs = duration % 60;
            this.otpTimerText.textContent = `Code expires in ${mins}:${String(secs).padStart(2, '0')}`;

            if (duration <= 0) {
                clearInterval(this.otpTimerInterval);
                this.otpTimerText.textContent = "Code expired. Please resend.";
            }

            if (resendDelay > 0) {
                this.btnResendOtp.textContent = `Resend Code (${resendDelay}s)`;
            } else if (resendDelay === 0) {
                this.btnResendOtp.disabled = false;
                this.btnResendOtp.classList.remove("disabled");
                this.btnResendOtp.textContent = "Resend OTP";
            }
        }, 1000);
    }

    async handleResendOtpTrigger() {
        if (!this.otpSession) return;

        try {
            const res = await fetch(`${SERVER_URL}/api/auth/resend-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    target: this.otpSession.target,
                    type: this.otpSession.type
                })
            });

            const data = await res.json();
            if (!res.ok) {
                alert(data.error || "Resend failed.");
                return;
            }

            alert("New verification code sent!");
            this.devOtpCode.textContent = data.otpDevVal;
            this.devOtpToast.classList.remove("hidden");
            this.startOtpTimer();
        } catch (e) {
            console.error(e);
            alert("Resend failed. Network connection error.");
        }
    }

    async handleForgotSubmit() {
        const target = document.getElementById("forgot-target").value.trim();
        if (!target) {
            alert("Please enter your registered email or phone.");
            return;
        }

        const forgotBtn = document.getElementById("btn-forgot-submit");
        if (forgotBtn.disabled) return;
        const originalText = forgotBtn.innerHTML;
        forgotBtn.disabled = true;
        forgotBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending...';

        try {
            const res = await fetch(`${SERVER_URL}/api/auth/forgot-password`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ target })
            });

            const data = await res.json();
            if (!res.ok) {
                alert(data.error || "Request failed.");
                return;
            }

            this.forgotSession = {
                target,
                type: 'forgot'
            };

            // Show the forgot OTP verification card
            this.switchAuthCard("forgotOtp");
            if (this.forgotOtpTargetLabel) {
                this.forgotOtpTargetLabel.textContent = target.includes('@')
                    ? `Code sent to ${this.maskContact(target)}`
                    : `Code sent via SMS to ${this.maskContact(target)}`;
            }
            this.devOtpCode.textContent = data.otpDevVal;
            this.devOtpToast.classList.remove("hidden");
        } catch (e) {
            console.error(e);
            alert("Network connection error.");
        } finally {
            forgotBtn.disabled = false;
            forgotBtn.innerHTML = originalText;
        }
    }

    startForgotOtpTimer() {
        if (this.forgotOtpInterval) clearInterval(this.forgotOtpInterval);
        let remaining = 300; // 5 minutes
        this.forgotResendCooldown = 60;

        if (this.btnForgotResendOtp) {
            this.btnForgotResendOtp.disabled = true;
            this.btnForgotResendOtp.classList.add("disabled");
            this.btnForgotResendOtp.textContent = `Resend Code (60s)`;
        }

        this.forgotOtpInterval = setInterval(() => {
            remaining--;
            this.forgotResendCooldown--;

            const mins = Math.floor(remaining / 60);
            const secs = remaining % 60;
            if (this.forgotOtpTimerText) {
                this.forgotOtpTimerText.textContent = `Code expires in ${mins}:${secs.toString().padStart(2, '0')}`;
            }

            if (this.forgotResendCooldown > 0 && this.btnForgotResendOtp) {
                this.btnForgotResendOtp.textContent = `Resend Code (${this.forgotResendCooldown}s)`;
            } else if (this.forgotResendCooldown <= 0 && this.btnForgotResendOtp) {
                this.btnForgotResendOtp.disabled = false;
                this.btnForgotResendOtp.classList.remove("disabled");
                this.btnForgotResendOtp.textContent = "Resend Code";
            }

            if (remaining <= 0) {
                clearInterval(this.forgotOtpInterval);
                if (this.forgotOtpTimerText) {
                    this.forgotOtpTimerText.textContent = "Code expired. Please resend.";
                }
            }
        }, 1000);
    }

    async handleForgotResendOtp() {
        if (!this.forgotSession) return;

        this.btnForgotResendOtp.disabled = true;
        this.btnForgotResendOtp.textContent = "Sending...";

        try {
            const res = await fetch(`${SERVER_URL}/api/auth/resend-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    target: this.forgotSession.target,
                    type: 'forgot'
                })
            });

            const data = await res.json();
            if (!res.ok) {
                alert(data.error || "Resend failed.");
                return;
            }

            this.devOtpCode.textContent = data.otpDevVal;
            this.devOtpToast.classList.remove("hidden");
            this.startForgotOtpTimer();
        } catch (e) {
            console.error(e);
            alert("Resend failed. Network connection error.");
        }
    }

    async handleForgotOtpSubmit() {
        if (!this.forgotSession) return;

        let code = "";
        this.forgotOtpBoxes.forEach(box => {
            code += box.value;
        });

        if (code.length < 6) {
            alert("Please enter the complete 6-digit verification code.");
            return;
        }

        const otpBtn = document.getElementById("btn-forgot-otp-submit");
        if (otpBtn.disabled) return;
        const originalText = otpBtn.innerHTML;
        otpBtn.disabled = true;
        otpBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Verifying...';

        try {
            const res = await fetch(`${SERVER_URL}/api/auth/verify-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    target: this.forgotSession.target,
                    code,
                    type: 'forgot'
                })
            });

            const data = await res.json();
            if (!res.ok) {
                otpBtn.disabled = false;
                otpBtn.innerHTML = originalText;
                alert(data.error || "Verification failed.");
                return;
            }

            // OTP verified! Store the reset token and go to password page
            if (this.forgotOtpInterval) clearInterval(this.forgotOtpInterval);
            this.forgotSession.resetToken = data.reset_token;
            this.switchAuthCard("reset");
        } catch (e) {
            console.error(e);
            otpBtn.disabled = false;
            otpBtn.innerHTML = originalText;
            alert("Connection error during verification.");
        } finally {
            otpBtn.disabled = false;
            otpBtn.innerHTML = originalText;
        }
    }

    async handleResetSubmit() {
        if (!this.forgotSession || !this.forgotSession.resetToken) {
            alert("Your reset session has expired. Please restart the password recovery process.");
            this.switchAuthCard("forgot");
            return;
        }

        const password = document.getElementById("reset-password-input").value;
        const confirm = document.getElementById("reset-confirm-input").value;

        if (!password || !confirm) {
            alert("Please fill in all fields.");
            return;
        }

        if (password !== confirm) {
            alert("Passwords do not match.");
            return;
        }

        if (!this.validatePasswordStrength(password, "reset")) {
            alert("New password does not meet strength requirements.");
            return;
        }

        const resetBtn = document.getElementById("btn-reset-submit");
        if (resetBtn.disabled) return;
        const originalText = resetBtn.innerHTML;
        resetBtn.disabled = true;
        resetBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Updating...';

        try {
            const res = await fetch(`${SERVER_URL}/api/auth/reset-password`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    target: this.forgotSession.target,
                    token: this.forgotSession.resetToken,
                    password
                })
            });

            const data = await res.json();
            if (!res.ok) {
                if (data.error && data.error.includes("expired")) {
                    alert(data.error);
                    this.switchAuthCard("forgot");
                } else {
                    alert(data.error || "Reset failed.");
                }
                return;
            }

            this.forgotSession = null;
            alert("Your password has been successfully updated. Please sign in with your new password.");
            this.switchAuthCard("login");
        } catch (e) {
            console.error(e);
            alert("Network connection error.");
        } finally {
            resetBtn.disabled = false;
            resetBtn.innerHTML = originalText;
        }
    }

    refreshGPS(showNotification) {
        if (!navigator.geolocation) return;

        if (!this.watchId) {
            this.watchId = navigator.geolocation.watchPosition(
                (pos) => {
                    const lat = pos.coords.latitude;
                    const lng = pos.coords.longitude;
                    const accuracy = pos.coords.accuracy;

                    this.gps = { lat, lng };
                    this.syncGPSUI();

                    if (this.homeUserMarker) {
                        this.homeUserMarker.setLatLng([lat, lng]);
                    }
                    if (this.homeMap) {
                        if (!this.accuracyCircle) {
                            this.accuracyCircle = L.circle([lat, lng], {
                                radius: accuracy,
                                color: '#0066cc',
                                fillColor: '#0066cc',
                                fillOpacity: 0.15,
                                weight: 1
                            }).addTo(this.homeMap);
                        } else {
                            this.accuracyCircle.setLatLng([lat, lng]);
                            this.accuracyCircle.setRadius(accuracy);
                        }
                    }

                    if (this.consoleUserMarker) {
                        this.consoleUserMarker.setLatLng([lat, lng]);
                    }
                },
                (err) => {
                    console.warn("GPS Watch Error: ", err);
                    const chatGeofenceAddress = document.getElementById('chat-geofence-address');
                    if (err.code === err.PERMISSION_DENIED) {
                        this.addressSearchInput.value = "Location permissions denied";
                        if (chatGeofenceAddress) chatGeofenceAddress.textContent = "Location permissions denied";
                    } else if (this.addressSearchInput.value === "Locating...") {
                        this.addressSearchInput.value = "Unknown Location";
                        if (chatGeofenceAddress) chatGeofenceAddress.textContent = "Unknown Location";
                    }
                },
                { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
            );
        }
    }

    isInsidePozorrubio(lat, lng) {
        return (lat >= GEOFENCE.minLat && lat <= GEOFENCE.maxLat &&
            lng >= GEOFENCE.minLng && lng <= GEOFENCE.maxLng);
    }

    async syncGPSUI() {
        if (!this.addressSearchInput.value || this.addressSearchInput.value.includes("📍") || this.addressSearchInput.value.includes("16.1")) {
            this.addressSearchInput.value = "Locating...";
            const chatGeofenceAddress = document.getElementById('chat-geofence-address');
            if (chatGeofenceAddress && (chatGeofenceAddress.textContent === "Unknown Location" || chatGeofenceAddress.textContent.includes("📍"))) {
                chatGeofenceAddress.textContent = "Locating...";
            }
        }

        if (this.homeMap && this.homeUserMarker) {
            this.homeUserMarker.setLatLng(this.gps);
        }

        if (this.consoleMap && this.consoleUserMarker) {
            this.consoleUserMarker.setLatLng(this.gps);
        }

        const currentLatStr = this.gps.lat.toFixed(5);
        const currentLngStr = this.gps.lng.toFixed(5);
        const locKey = `${currentLatStr},${currentLngStr}`;
        if (this._lastSyncLocKey === locKey) return;
        this._lastSyncLocKey = locKey;

        try {
            let result = null;
            if (window.BarangayService) {
                result = await window.BarangayService.resolveLocation(this.gps.lat, this.gps.lng);
            }
            if (!result || !result.success) {
                const res = await fetch(`${SERVER_URL}/api/geocode/reverse?lat=${this.gps.lat}&lng=${this.gps.lng}`);
                if (res.ok) result = await res.json();
            }

            if (result && result.success) {
                this._resolvedBarangay = result.barangay;
                this.currentDetectedBarangay = result.barangay;
                this.registerCitizenBarangayRoom();
                const addressStr = result.formattedAddress || `${result.barangay || ''}, ${result.municipality || 'Pozorrubio'}, ${result.province || 'Pangasinan'}`;
                this.addressSearchInput.value = addressStr;
                const chatGeofenceAddress = document.getElementById('chat-geofence-address');
                if (chatGeofenceAddress) chatGeofenceAddress.textContent = addressStr;
                console.log(`[CitizenClient] GPS UI updated: ${addressStr} (Barangay: ${result.barangay}, source: ${result.source})`);
            } else {
                throw new Error("Location resolution returned unsuccessful");
            }
        } catch (err) {
            console.error("Reverse geocoding error:", err);
            this.addressSearchInput.value = "Unknown Location";
            const chatGeofenceAddress = document.getElementById('chat-geofence-address');
            if (chatGeofenceAddress) chatGeofenceAddress.textContent = "Unknown Location";
        }
    }

    updateRespondersOnMap() {
        if (!this.homeMap) return;

        // Clear existing markers
        Object.values(this.responderMarkers).forEach(m => this.homeMap.removeLayer(m));
        this.responderMarkers = {};

        this.responders.forEach(st => {
            let color = "#3b82f6";
            if (st.type === "fire") color = "#f59e0b";
            if (st.type === "medical") color = "#ef4444";

            let repIconHTML = `<div style="background-color:${color}; width:24px; height:24px; border-radius:50%; border:2px solid #fff; box-shadow:0 2px 5px rgba(0,0,0,0.3); display:flex; align-items:center; justify-content:center;" title="${st.name}">
                <i class="fa-solid ${st.icon}" style="color:white; font-size:12px;"></i>
            </div>`;

            const stationIcon = L.divIcon({
                className: `station-marker rep-${st.id}`,
                html: repIconHTML,
                iconAnchor: [12, 12]
            });

            const m = L.marker([st.lat, st.lng], { icon: stationIcon })
                .bindPopup(`<b>${st.name}</b><br>Status: ${st.status === 'busy' ? 'Busy/Dispatched' : 'Available'}`)
                .addTo(this.homeMap);
            
            this.responderMarkers[st.id] = m;
        });
    }

    initHomepageMap() {
        if (this.homeMap) return;

        let center = [this.gps.lat, this.gps.lng];
        let zoom = 14;
        try {
            const savedState = localStorage.getItem("alerto_user_map_state");
            if (savedState) {
                const parsed = JSON.parse(savedState);
                if (parsed.lat && parsed.lng && parsed.zoom) {
                    center = [parsed.lat, parsed.lng];
                    zoom = parsed.zoom;
                }
            }
        } catch (e) {
            console.error("Error reading saved map state:", e);
        }

        this.homeMap = L.map('homepage-map', {
            zoomControl: false,
            attributionControl: false
        }).setView(center, zoom);

        this.homeMap.on('moveend', () => {
            const c = this.homeMap.getCenter();
            localStorage.setItem("alerto_user_map_state", JSON.stringify({ lat: c.lat, lng: c.lng, zoom: this.homeMap.getZoom() }));
        });

        const savedType = localStorage.getItem("alerto_user_map_type") || "default";
        const tileLayers = {
            'default': 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
            'satellite': 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
            'terrain': 'https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}'
        };
        const layerUrl = tileLayers[savedType] || tileLayers['default'];

        this.homeTileLayer = L.tileLayer(layerUrl);
        this.homeTileLayer.addTo(this.homeMap);

        // Sync map type UI
        const options = document.querySelectorAll(".map-type-option");
        options.forEach(o => {
            if (o.dataset.type === savedType) o.classList.add("active");
            else o.classList.remove("active");
        });

        const profileImg = (this.activeUser && this.activeUser.profile_image) 
            ? (this.activeUser.profile_image.startsWith('http') || this.activeUser.profile_image.startsWith('data:') ? this.activeUser.profile_image : (this.activeUser.profile_image.startsWith('/') ? this.activeUser.profile_image : `/${this.activeUser.profile_image}`))
            : '/public/logo.png';

        const pinHtml = `
            <div style="position: relative; width: 64px; height: 72px; display: flex; justify-content: center; align-items: flex-start; filter: drop-shadow(0px 2px 4px rgba(0,0,0,0.3));">
                <div style="position: absolute; bottom: 4px; width: 12px; height: 12px; background: #F05023; transform: rotate(45deg); border-radius: 2px;"></div>
                <img src="${profileImg}" style="position: absolute; top: 0; width: 64px; height: 64px; border-radius: 24px; border: 3px solid #F05023; object-fit: cover; background: white;" onerror="this.src='/public/logo.png'">
            </div>
        `;

        const citizenDivIcon = L.divIcon({
            className: 'citizen-marker-home',
            html: pinHtml,
            iconSize: [64, 72],
            iconAnchor: [32, 72]
        });

        this.homeUserMarker = L.marker([this.gps.lat, this.gps.lng], {
            icon: citizenDivIcon
        }).addTo(this.homeMap);

        this.updateRespondersOnMap();
        this.updateFloodZonesOnMap();
        this.fetchInitialFloodZones();
        this.registerCitizenBarangayRoom();
    }

    normalizeBrgyStr(val) {
        return String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
    }

    registerCitizenBarangayRoom() {
        if (!this.socket || !this.socket.connected) return;
        const candidates = [];
        if (this.activeUser && this.activeUser.barangay) candidates.push(this.activeUser.barangay);
        if (this.activeUser && this.activeUser.address) candidates.push(this.activeUser.address);
        if (this._resolvedBarangay) candidates.push(this._resolvedBarangay);
        candidates.forEach(c => {
            const norm = this.normalizeBrgyStr(c);
            if (norm) {
                this.socket.emit('register-citizen-barangay', { barangay: norm });
            }
        });
    }

    isTargetBarangayMatch(targetBarangay) {
        const targetBrgy = this.normalizeBrgyStr(targetBarangay);
        if (!targetBrgy) return false;
        const userBrgy = this.activeUser && this.activeUser.barangay ? this.normalizeBrgyStr(this.activeUser.barangay) : '';
        const userAddr = this.activeUser && this.activeUser.address ? String(this.activeUser.address).toLowerCase() : '';
        const detectedBrgy = this.normalizeBrgyStr(this._resolvedBarangay || this.currentDetectedBarangay);
        if (userBrgy && (userBrgy === targetBrgy || userBrgy.includes(targetBrgy))) return true;
        if (userAddr && userAddr.includes(targetBrgy)) return true;
        if (detectedBrgy && detectedBrgy === targetBrgy) return true;
        return false;
    }

    handleIncomingBarangayNotification(notif, linkedZone = null) {
        if (!notif || !notif.barangay) return;
        if (!this.isTargetBarangayMatch(notif.barangay)) return;
        if (!this.seenBarangayNotifIds) this.seenBarangayNotifIds = new Set();
        const key = String(notif.id || `${notif.barangay}-${notif.created_at || ''}`);
        if (this.seenBarangayNotifIds.has(key)) return;
        this.seenBarangayNotifIds.add(key);

        this.receiveBroadcastAlert({
            id: notif.id,
            title: notif.title || `🌊 FLOOD ALERT: Barangay ${notif.barangay}`,
            category: notif.severity || 'warning',
            message: notif.message,
            timestamp: notif.created_at || Date.now()
        });

        if (linkedZone && linkedZone.id) {
            this.updateFloodZonesOnMap(linkedZone.id);
        }
    }

    renderCitizenActiveFloodsBadge() {
        const existing = document.getElementById('citizen-active-floods-pill');
        const zones = (this.flood_zones || []).filter(z =>
            z && !['deleted', 'subsided', 'rejected', 'resolved'].includes(String(z.status || 'active').toLowerCase())
        );

        if (zones.length === 0) {
            if (existing) existing.remove();
            return;
        }

        const mapContainer = document.getElementById('home-map');
        if (!mapContainer || !mapContainer.parentElement) return;

        let pill = existing;
        if (!pill) {
            pill = document.createElement('button');
            pill.id = 'citizen-active-floods-pill';
            pill.type = 'button';
            pill.style.cssText = 'position:absolute; bottom:116px; left:14px; z-index:950; display:flex; align-items:center; gap:7px; padding:9px 14px; border-radius:999px; border:2px solid #ffffff; background:linear-gradient(135deg,#dc2626,#ea580c); color:#ffffff; font-size:12px; font-weight:800; box-shadow:0 4px 14px rgba(220,38,38,0.45); cursor:pointer;';
            pill.addEventListener('click', () => {
                const active = (this.flood_zones || []).filter(z =>
                    z && !['deleted', 'subsided', 'rejected', 'resolved'].includes(String(z.status || 'active').toLowerCase())
                );
                if (active.length === 0) return;
                this._citizenFloodFocusIdx = ((this._citizenFloodFocusIdx || 0) % active.length);
                const target = active[this._citizenFloodFocusIdx];
                this._citizenFloodFocusIdx = (this._citizenFloodFocusIdx + 1) % active.length;
                this.updateFloodZonesOnMap(target.id);
            });
            mapContainer.parentElement.appendChild(pill);
        }

        const brgys = [...new Set(zones.map(z => z.barangay).filter(Boolean))];
        pill.innerHTML = `<i class="fa-solid fa-house-flood-water"></i><span>Baha sa ${brgys.join(', ')} (${zones.length}) &bull; Tingnan</span>`;
    }

    async fetchInitialFloodZones() {
        try {
            const res = await fetch(`${SERVER_URL}/api/flood-zones`);
            const data = await res.json();
            if (data && data.success && Array.isArray(data.flood_zones)) {
                this.flood_zones = data.flood_zones;
                this.updateFloodZonesOnMap();
            }
        } catch (e) {}
    }

    updateFloodZonesOnMap(focusZoneId = null) {
        if (!this.homeMap) return;
        if (this.citizenFloodLayers) {
            this.citizenFloodLayers.forEach(l => {
                if (this.homeMap.hasLayer(l)) this.homeMap.removeLayer(l);
            });
        }
        this.citizenFloodLayers = [];

        const zones = this.flood_zones || [];
        zones.forEach(zone => {
            if (!zone || !Array.isArray(zone.coordinates) || zone.coordinates.length === 0) return;

            const sev = (zone.severity || 'high').toLowerCase();
            let color = '#ea580c', fillColor = '#f97316', sevLabel = 'High (Waist Deep)';
            if (sev === 'critical') {
                color = '#dc2626'; fillColor = '#ef4444'; sevLabel = 'Critical (Chest–Roof Deep)';
            } else if (sev === 'moderate') {
                color = '#ca8a04'; fillColor = '#eab308'; sevLabel = 'Moderate (Knee Deep)';
            } else if (sev === 'low') {
                color = '#16a34a'; fillColor = '#22c55e'; sevLabel = 'Low (Ankle Deep / Passable)';
            }

            let shapeLayer = null;
            if (zone.shape_type === 'circle' && zone.coordinates[0] && zone.coordinates[0].length >= 2) {
                shapeLayer = L.circle([Number(zone.coordinates[0][0]), Number(zone.coordinates[0][1])], {
                    radius: Number(zone.radius) || 180,
                    color,
                    weight: 3,
                    fillColor,
                    fillOpacity: 0.38
                });
            } else if (zone.coordinates.length >= 3) {
                shapeLayer = L.polygon(zone.coordinates, {
                    color,
                    weight: 3,
                    fillColor,
                    fillOpacity: 0.38
                });
            } else if (zone.coordinates.length >= 1) {
                shapeLayer = L.circle([Number(zone.coordinates[0][0]), Number(zone.coordinates[0][1])], {
                    radius: 120,
                    color,
                    weight: 3,
                    fillColor,
                    fillOpacity: 0.38
                });
            }

            if (shapeLayer) {
                const timeStr = new Date(Number(zone.created_at) || zone.created_at || Date.now()).toLocaleString();
                const photoHtml = zone.photo_url
                    ? `<div style="margin:6px 0;"><img src="${zone.photo_url}" class="flood-popup-photo" style="max-width:100%; max-height:140px; border-radius:8px; cursor:pointer; object-fit:cover; display:block;" title="Tap to view full photo" /></div>`
                    : '';
                const popupHtml = `
                    <div style="min-width:220px; max-width:270px; font-family:inherit;">
                        <div style="font-weight:800; color:${color}; font-size:13px; margin-bottom:4px;">
                            🌊 FLOOD POLYGON: Brgy. ${zone.barangay}
                        </div>
                        <div style="font-size:12px; font-weight:700; color:#1e293b; margin-bottom:4px;">
                            📍 ${zone.location_label || `Barangay ${zone.barangay}`}
                        </div>
                        <div style="font-size:11px; color:#475569; margin-bottom:4px;">
                            <b>Severity:</b> ${sevLabel}
                        </div>
                        <div style="font-size:11px; color:#475569; margin-bottom:6px;">
                            <b>Status:</b> ${zone.status || 'Active'}
                        </div>
                        <div style="font-size:12px; color:#334155; background:#f8fafc; padding:6px 8px; border-radius:6px; border-left:3px solid ${color}; margin-bottom:6px;">
                            ${zone.description || 'Iwasan ang binabahang lugar.'}
                        </div>
                        ${photoHtml}
                        <div style="font-size:10px; color:#64748b;">Reported: ${timeStr} by ${zone.created_by || `Brgy ${zone.barangay} Admin`}</div>
                    </div>
                `;
                shapeLayer.bindPopup(popupHtml);
                shapeLayer.addTo(this.homeMap);
                this.citizenFloodLayers.push(shapeLayer);

                if (focusZoneId && zone.id === focusZoneId) {
                    const cLat = zone.center_lat || (zone.coordinates[0] && zone.coordinates[0][0]);
                    const cLng = zone.center_lng || (zone.coordinates[0] && zone.coordinates[0][1]);
                    if (cLat && cLng) {
                        this.homeMap.setView([Number(cLat), Number(cLng)], 16);
                        shapeLayer.openPopup();
                    }
                }
            }
        });
        this.renderCitizenActiveFloodsBadge();
    }

    transitionAppState(state) {
        if (sessionStorage.getItem("alerto-token")) {
            sessionStorage.setItem("alerto-last-state", state);
        } else {
            localStorage.setItem("alerto-last-state", state);
        }
        if (state === "homepage" || state === "home") {
            this.stateSosChat.classList.remove("active");
            if (this.stateProfile) this.stateProfile.classList.remove("active");
            this.stateHomepage.classList.add("active");
            setTimeout(() => {
                if (this.homeMap) this.homeMap.invalidateSize();
            }, 100);
        } else if (state === "chat") {
            this.stateHomepage.classList.remove("active");
            if (this.stateProfile) this.stateProfile.classList.remove("active");
            this.stateSosChat.classList.add("active");
            this.initConsoleMap();
        } else if (state === "profile") {
            this.stateHomepage.classList.remove("active");
            this.stateSosChat.classList.remove("active");
            if (this.stateProfile) this.stateProfile.classList.add("active");
            this.syncProfileUI();
        }
    }

    initConsoleMap() {
        if (this.consoleMap) {
            setTimeout(() => {
                this.consoleMap.invalidateSize();
                this.consoleUserMarker.setLatLng(this.gps);
                this.consoleMap.panTo(this.gps);
            }, 120);
            return;
        }

        setTimeout(() => {
            this.consoleMap = L.map('console-map', {
                zoomControl: false,
                attributionControl: false
            }).setView([this.gps.lat, this.gps.lng], 14);

            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png').addTo(this.consoleMap);

            const profileImg = (this.activeUser && this.activeUser.profile_image) 
                ? (this.activeUser.profile_image.startsWith('http') || this.activeUser.profile_image.startsWith('data:') ? this.activeUser.profile_image : (this.activeUser.profile_image.startsWith('/') ? this.activeUser.profile_image : `/${this.activeUser.profile_image}`))
                : '/public/logo.png';

            const pinHtml = `
                <div style="position: relative; width: 64px; height: 72px; display: flex; justify-content: center; align-items: flex-start; filter: drop-shadow(0px 2px 4px rgba(0,0,0,0.3));">
                    <div style="position: absolute; bottom: 4px; width: 12px; height: 12px; background: #F05023; transform: rotate(45deg); border-radius: 2px;"></div>
                    <img src="${profileImg}" style="position: absolute; top: 0; width: 64px; height: 64px; border-radius: 24px; border: 3px solid #F05023; object-fit: cover; background: white;" onerror="this.src='/public/logo.png'">
                </div>
            `;

            const divIcon = L.divIcon({
                className: 'citizen-marker-console',
                html: pinHtml,
                iconSize: [64, 72],
                iconAnchor: [32, 72]
            });

            this.consoleUserMarker = L.marker([this.gps.lat, this.gps.lng], {
                icon: divIcon,
                draggable: true
            }).addTo(this.consoleMap);

            this.consoleUserMarker.on('dragend', (e) => {
                const pos = e.target.getLatLng();
                if (this.isInsidePozorrubio(pos.lat, pos.lng)) {
                    this.gps = { lat: pos.lat, lng: pos.lng };
                    this.syncGPSUI();
                    this.updateSOSLocationOnServer();
                } else {
                    alert("Geofence Limit: Location snapped back inside Pozorrubio.");
                    this.consoleUserMarker.setLatLng(this.gps);
                }
            });

            // Store the current tile layer reference for the console map
            this.consoleTileLayer = null;
            const defaultTileUrl = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

            // Apply saved console map type
            const consoleTileLayers = {
                'default': 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
                'satellite': 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
                'terrain': 'https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}'
            };
            const savedConsoleMapType = localStorage.getItem("alerto_console_map_type") || "default";
            // Remove default tile layer and add saved one
            this.consoleMap.eachLayer((layer) => {
                if (layer instanceof L.TileLayer) this.consoleMap.removeLayer(layer);
            });
            this.consoleTileLayer = L.tileLayer(consoleTileLayers[savedConsoleMapType] || defaultTileUrl).addTo(this.consoleMap);

            // Map style toggle button + dropdown
            const btnMapStyleToggle = document.getElementById("btn-map-style-toggle");
            const mapStyleDropdown = document.getElementById("console-map-style-dropdown");

            if (btnMapStyleToggle && mapStyleDropdown) {
                // Toggle dropdown on icon click
                btnMapStyleToggle.addEventListener("click", (e) => {
                    e.stopPropagation();
                    mapStyleDropdown.classList.toggle("hidden");
                });

                // Close dropdown when clicking outside
                document.addEventListener("click", (e) => {
                    if (!mapStyleDropdown.contains(e.target) && e.target !== btnMapStyleToggle) {
                        mapStyleDropdown.classList.add("hidden");
                    }
                });

                // Highlight active type
                const allOpts = mapStyleDropdown.querySelectorAll(".console-map-type-opt");
                allOpts.forEach(opt => {
                    if (opt.dataset.type === savedConsoleMapType) {
                        opt.style.background = "#3b82f6";
                        opt.style.color = "white";
                    }
                    opt.addEventListener("click", () => {
                        const type = opt.dataset.type;
                        if (this.consoleTileLayer) this.consoleMap.removeLayer(this.consoleTileLayer);
                        this.consoleTileLayer = L.tileLayer(consoleTileLayers[type] || defaultTileUrl).addTo(this.consoleMap);
                        localStorage.setItem("alerto_console_map_type", type);
                        // Update highlight
                        allOpts.forEach(o => { o.style.background = "none"; o.style.color = "var(--text-primary)"; });
                        opt.style.background = "#3b82f6";
                        opt.style.color = "white";
                        mapStyleDropdown.classList.add("hidden");
                    });
                });
            }

        }, 120);

        // Hide/Show map toggle (outside setTimeout so it's always registered)
        const btnToggleMap = document.getElementById("btn-toggle-console-map");
        const consoleMapEl = document.getElementById("console-map");
        if (btnToggleMap && consoleMapEl) {
            // Restore saved visibility
            const savedHidden = localStorage.getItem("alerto_console_map_hidden") === "true";
            if (savedHidden) {
                consoleMapEl.style.display = "none";
                btnToggleMap.querySelector("i").className = "fa-solid fa-chevron-down";
            }

            btnToggleMap.addEventListener("click", () => {
                const isHidden = consoleMapEl.style.display === "none";
                if (isHidden) {
                    consoleMapEl.style.display = "";
                    btnToggleMap.querySelector("i").className = "fa-solid fa-chevron-up";
                    localStorage.setItem("alerto_console_map_hidden", "false");
                    // Refresh map tiles after showing
                    if (this.consoleMap) {
                        setTimeout(() => this.consoleMap.invalidateSize(), 150);
                    }
                } else {
                    consoleMapEl.style.display = "none";
                    btnToggleMap.querySelector("i").className = "fa-solid fa-chevron-down";
                    localStorage.setItem("alerto_console_map_hidden", "true");
                }
            });
        }
    }

    locateMe() {
        if (!navigator.geolocation) {
            alert("Your browser does not support geolocation.");
            return;
        }

        const btn = document.getElementById("gps-recenter");
        if (btn) btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i>';

        navigator.geolocation.getCurrentPosition(
            (pos) => {
                this.manualLocationOverride = false;
                if (btn) btn.innerHTML = '<i class="fa-solid fa-location-arrow"></i>';

                const lat = pos.coords.latitude;
                const lng = pos.coords.longitude;

                this.gps = { lat, lng };
                this.syncGPSUI();

                if (this.homeMap) {
                    this.homeMap.flyTo([lat, lng], 17, {
                        animate: true,
                        duration: 1.5
                    });
                }

                // Ensure real-time tracking is active
                this.refreshGPS(false);
            },
            (err) => {
                if (btn) btn.innerHTML = '<i class="fa-solid fa-location-arrow" style="color: #ef4444;"></i>';
                if (err.code === err.PERMISSION_DENIED) {
                    alert("Location permission denied. Please enable location services in your browser settings to use 'Locate Me'.");
                } else if (err.code === err.POSITION_UNAVAILABLE) {
                    alert("Location information is unavailable. Please check your GPS signal.");
                } else if (err.code === err.TIMEOUT) {
                    alert("Location request timed out. Please try again or check your GPS signal.");
                } else {
                    alert("An unknown error occurred while fetching your location.");
                }
            },
            { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 }
        );
    }

    toggleFloodLayer() {
        const isActive = this.pillFlood.getAttribute("data-active") === "true";
        if (isActive) {
            this.pillFlood.setAttribute("data-active", "false");
            if (this.floodOverlay) {
                this.homeMap.removeLayer(this.floodOverlay);
                this.floodOverlay = null;
            }
        } else {
            this.pillFlood.setAttribute("data-active", "true");
            const coords = [
                [16.1450, 120.5350],
                [16.1360, 120.5550],
                [16.1280, 120.5700],
                [16.1320, 120.5750],
                [16.1480, 120.5450]
            ];
            this.floodOverlay = L.polygon(coords, {
                color: '#ef4444',
                fillColor: '#ef4444',
                fillOpacity: 0.25,
                weight: 2
            }).addTo(this.homeMap);
            this.homeMap.fitBounds(this.floodOverlay.getBounds());
            alert("Active Flood Risk boundaries toggled!");
        }
    }

    toggleWaterLayer() {
        const isActive = this.pillWater.getAttribute("data-active") === "true";
        if (isActive) {
            this.pillWater.setAttribute("data-active", "false");
            if (this.waterOverlay) {
                this.homeMap.removeLayer(this.waterOverlay);
                this.waterOverlay = null;
            }
        } else {
            this.pillWater.setAttribute("data-active", "true");
            const coords = [
                [16.1150, 120.5400],
                [16.1150, 120.5550],
                [16.1050, 120.5550],
                [16.1050, 120.5400]
            ];
            this.waterOverlay = L.polygon(coords, {
                color: '#0066cc',
                fillColor: '#0066cc',
                fillOpacity: 0.18,
                weight: 1.5
            }).addTo(this.homeMap);
            this.homeMap.fitBounds(this.waterOverlay.getBounds());
            alert("High water warning areas plotted.");
        }
    }

    async triggerSOSFlow() {
        if (this.isTriggeringSos) return;
        this.isTriggeringSos = true;

        if (!this.activeUser) {
            this.isTriggeringSos = false;
            alert("Please verify your credentials and Log In first.");
            return;
        }

        // Show geolocation transition spinner
        this.locationLoader.classList.remove("hidden");

        setTimeout(async () => {
            this.locationLoader.classList.add("hidden");

            // Check geofence and STRICT GPS ENFORCEMENT
            if (!this.isInsidePozorrubio(this.gps.lat, this.gps.lng)) {
                this.isTriggeringSos = false;
                alert("STRICT GPS REQUIREMENT: Your location is outside the Pozorrubio geofence. ALERTO-POZ requires accurate location to dispatch responders.");
                return;
            }
            if (this.gps.lat === POZORRUBIO_PLAZA.lat && this.gps.lng === POZORRUBIO_PLAZA.lng) {
                this.isTriggeringSos = false;
                alert("STRICT GPS REQUIREMENT: Location access is denied or unavailable. You MUST enable GPS to send an SOS Alert.");
                return;
            }

            if (!this.activeUser.phone || this.activeUser.phone.trim() === '') {
                this.isTriggeringSos = false;
                alert("Please update your contact number before sending an emergency request.\n\nYou can add your phone number in the Profile / Account Settings.");
                return;
            }

            const hasPasscode = this.activeUser.hasPasscode || this.activeUser.passcode === "SET";
            if (!hasPasscode) {
                this.isTriggeringSos = false;
                alert("Please create a passcode before sending an emergency request.\n\nYou can create your passcode in the Profile / Account Settings.");
                return;
            }

            try {
                // FIRST: Check if active report exists without creating a draft
                let checkData = null;
                try {
                    const checkController = new AbortController();
                    const checkTimeout = setTimeout(() => checkController.abort(), 4000);
                    const checkRes = await fetch(`${SERVER_URL}/api/incidents/active?userId=${this.activeUser.id}&phone=${encodeURIComponent(this.activeUser.phone || '')}`, { signal: checkController.signal });
                    clearTimeout(checkTimeout);
                    if (checkRes.ok) {
                        checkData = await checkRes.json();
                    }
                } catch (checkErr) {
                    console.warn("Could not check active emergency status from Command Center:", checkErr);
                }

                if (checkData && checkData.hasActive && checkData.incident) {
                    const modalOverlay = document.createElement("div");
                    modalOverlay.style.position = "fixed";
                    modalOverlay.style.top = "0"; modalOverlay.style.left = "0"; modalOverlay.style.width = "100%"; modalOverlay.style.height = "100%";
                    modalOverlay.style.backgroundColor = "rgba(0,0,0,0.7)";
                    modalOverlay.style.zIndex = "9999";
                    modalOverlay.style.display = "flex"; modalOverlay.style.justifyContent = "center"; modalOverlay.style.alignItems = "center";
                    
                    const modalBox = document.createElement("div");
                    modalBox.style.backgroundColor = "#F6EDE5";
                    modalBox.style.padding = "24px";
                    modalBox.style.borderRadius = "16px";
                    modalBox.style.width = "90%";
                    modalBox.style.maxWidth = "400px";
                    modalBox.style.textAlign = "center";
                    modalBox.style.fontFamily = "inherit";
                    
                    const activeCat = (checkData.incident && checkData.incident.category && checkData.incident.category !== 'draft') ? checkData.incident.category.toUpperCase() : '';
                    const promptMsg = activeCat
                        ? `You have an active <b>${activeCat}</b> emergency report in progress. What would you like to do?`
                        : `You already have an active emergency report. What would you like to do?`;

                    modalBox.innerHTML = `
                        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                            <span style="font-size: 22px;">⚠️</span>
                            <h3 style="margin: 0; color: #222; font-weight: 800; font-size: 18px; flex: 1; text-align: center;">Active Emergency Report Found</h3>
                            <span id="modal-btn-close-active" style="font-size: 20px; color: #888; cursor: pointer; line-height: 1; font-weight: 400;">✕</span>
                        </div>
                        <hr style="border: 0; border-top: 2px solid #F05628; margin: 10px 0 20px 0;" />
                        <p style="color: #333; margin-bottom: 25px; font-size: 15px;">${promptMsg}</p>
                        <div style="display: flex; justify-content: space-between; gap: 10px;">
                            <button id="modal-btn-start-new" style="flex: 1; padding: 14px; border: none; border-radius: 8px; background-color: #E5E7EB; color: #222; font-weight: 700; font-size: 14px; cursor: pointer;">START NEW</button>
                            <button id="modal-btn-continue" style="flex: 1; padding: 14px; border: none; border-radius: 8px; background-color: #F05628; color: white; font-weight: 700; font-size: 14px; cursor: pointer;">CONTINUE</button>
                        </div>
                    `;
                    modalOverlay.appendChild(modalBox);
                    document.body.appendChild(modalOverlay);

                    document.getElementById("modal-btn-close-active").onclick = () => {
                        document.body.removeChild(modalOverlay);
                        this.isTriggeringSos = false;
                    };

                    document.getElementById("modal-btn-start-new").onclick = async () => {
                        const startBtn = document.getElementById("modal-btn-start-new");
                        const continueBtn = document.getElementById("modal-btn-continue");
                        startBtn.disabled = true;
                        continueBtn.disabled = true;
                        startBtn.textContent = "PLEASE WAIT...";
                        try {
                            await this.createNewDraftAndEnterChat(true);
                            if (document.body.contains(modalOverlay)) {
                                document.body.removeChild(modalOverlay);
                            }
                        } catch (err) {
                            console.error("Start new emergency error:", err);
                            await this.createNewDraftAndEnterChat(true);
                            if (document.body.contains(modalOverlay)) {
                                document.body.removeChild(modalOverlay);
                            }
                        } finally {
                            this.isTriggeringSos = false;
                        }
                    };

                    document.getElementById("modal-btn-continue").onclick = async () => {
                        const startBtn = document.getElementById("modal-btn-start-new");
                        const continueBtn = document.getElementById("modal-btn-continue");
                        startBtn.disabled = true;
                        continueBtn.disabled = true;
                        if (document.body.contains(modalOverlay)) {
                            document.body.removeChild(modalOverlay);
                        }
                        this.activeIncident = checkData.incident;
                        this.selectedCategory = (this.activeIncident && this.activeIncident.category && this.activeIncident.category !== 'draft') ? this.activeIncident.category : null;
                        this.syncActiveIncidentStatus();
                        await this.restoreChatHistory();
                        this.transitionAppState("chat");
                        this.isTriggeringSos = false;
                    };

                    return; // exit the flow
                }

                // If no active report, proceed directly to creation
                await this.createNewDraftAndEnterChat(false);
                this.isTriggeringSos = false;

            } catch (e) {
                console.error("SOS Trigger Error", e);
                // Silently fallback to offline draft mode if server is unreachable or waking up
                await this.createNewDraftAndEnterChat(false);
                this.isTriggeringSos = false;
            }

        }, 800);
    }

    async createNewDraftAndEnterChat(forceNew) {
        // Create offline draft structure in case server is unreachable, cold-starting, or restarting
        const offlineDraft = {
            id: `DRAFT-${this.activeUser?.id || Date.now()}`,
            category: null,
            details: `Emergency report prepared by ${this.activeUser?.name || 'Citizen'}`,
            media: [],
            lat: this.gps?.lat || 16.1086,
            lng: this.gps?.lng || 120.5424,
            barangay: this._resolvedBarangay || (window.BarangayService && window.BarangayService.findPozorrubioBarangay ? window.BarangayService.findPozorrubioBarangay(this.gps?.lat, this.gps?.lng)?.name : null) || this.activeUser?.barangay || null,
            reporter: this.activeUser?.name || 'Citizen',
            reporterPhone: this.activeUser?.phone || '',
            reporterId: this.activeUser?.id || null,
            status: 'draft',
            createdAt: Date.now(),
            networkReceivedAt: null,
            assignedUnit: null,
            responseProgress: null,
            has_sent_messages: false,
            assigned_agency: 'MDRRMO',
            forceNew: !!forceNew,
            isOffline: true
        };

        const setupDraftSession = (incident) => {
            this.attachments = [];
            this.renderMediaPreviews();
            if (this.chatDetailsInput) this.chatDetailsInput.value = "";
            this.selectedCategory = (incident && incident.category && incident.category !== 'draft') ? incident.category : null;

            if (incident) {
                incident.category = this.selectedCategory;
            }
            this.activeIncident = incident;

            this.transitionAppState("chat");

            // Clear dynamic chat feed
            if (this.dynamicChatFeed) this.dynamicChatFeed.innerHTML = "";

            // Reset category UI
            const catGrid = document.querySelector(".emergency-categories-grid");
            if (catGrid) catGrid.classList.remove("has-selection");
            const categoryButtons = document.querySelectorAll(".chat-category-btn");
            categoryButtons.forEach(b => b.classList.remove("active"));
            if (this.selectedCategory) {
                const activeBtn = document.querySelector(`.chat-category-btn[data-cat="${this.selectedCategory}"]`);
                if (activeBtn) activeBtn.classList.add("active");
                if (catGrid) catGrid.classList.add("has-selection");
            }
            
            this.chatDetailsInput.disabled = false;
            this.chatSendBtn.disabled = false;
            this.btnAttachMedia.disabled = false;

            this.chatIncidentId.textContent = incident.id || "ALR-DRAFT";
            this.chatIncidentTime.textContent = incident.isOffline ? "Connecting..." : "Not Sent";
            this.reportStatusBadge.textContent = "Draft";
            this.reportStatusBadge.style.backgroundColor = "rgba(142, 142, 147, 0.15)";
            this.reportStatusBadge.style.color = "var(--text-secondary)";

            localStorage.setItem("alerto-active-incident", JSON.stringify(this.activeIncident));
        };

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 6000);

            const res = await fetch(`${SERVER_URL}/api/incidents/draft`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                    reporterId: this.activeUser.id,
                    reporterPhone: this.activeUser.phone,
                    lat: this.gps.lat,
                    lng: this.gps.lng,
                    barangay: this._resolvedBarangay || (window.BarangayService && window.BarangayService.findPozorrubioBarangay ? window.BarangayService.findPozorrubioBarangay(this.gps.lat, this.gps.lng)?.name : null) || this.activeUser.barangay || null,
                    reporter: this.activeUser.name,
                    createdAt: Date.now(),
                    forceNew: forceNew
                })
            });
            clearTimeout(timeoutId);

            let data = null;
            try {
                data = await res.json();
            } catch (_) {}

            if (res.status === 409 && !forceNew && data && data.incident) {
                // Conflict: Existing emergency found (fallback)
                this.activeIncident = data.incident;
                this.selectedCategory = (this.activeIncident && this.activeIncident.category && this.activeIncident.category !== 'draft') ? this.activeIncident.category : null;
                this.syncActiveIncidentStatus();
                await this.restoreChatHistory();
                this.transitionAppState("chat");
                return true;
            }

            if (res.status === 400 && data && data.error) {
                alert(data.error);
                return false;
            }

            if (!res.ok || !data || !data.success || !data.incident) {
                console.warn("Could not save initial draft to server; entering local emergency draft session.", res.status, data);
                setupDraftSession(offlineDraft);
                return true;
            }

            // Successful Draft Creation - Reset fresh state
            setupDraftSession(data.incident);
            return true;
        } catch (err) {
            console.warn("Could not connect to ALERTO-POZ Command Center immediately. Entering offline draft mode.", err);
            // Seamlessly fallback to offline draft session so the citizen is never blocked in an emergency
            setupDraftSession(offlineDraft);
            return true;
        }
    }

    formatManilaTimestamp(timestampMs) {
        const d = new Date(Number(timestampMs) || Date.now());
        const optionsDate = { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit' };
        const optionsTime = { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true };
        const dateStr = new Intl.DateTimeFormat('en-US', optionsDate).format(d);
        const timeStr = new Intl.DateTimeFormat('en-US', optionsTime).format(d);
        return `${dateStr} • ${timeStr}`;
    }

    async ensureIncidentActivated() {
        if (!this.activeIncident) return false;
        if (this.activeIncident.status !== "draft" && this.activeIncident.id && !String(this.activeIncident.id).startsWith("DRAFT-")) {
            return true;
        }

        if (this.isActivatingIncident) {
            return new Promise((resolve) => {
                const interval = setInterval(() => {
                    if (!this.isActivatingIncident) {
                        clearInterval(interval);
                        resolve(this.activeIncident && this.activeIncident.status !== "draft" && !String(this.activeIncident.id).startsWith("DRAFT-"));
                    }
                }, 200);
            });
        }

        this.isActivatingIncident = true;
        this.activeIncident.status = "pending";
        this.activeIncident.has_sent_messages = true;

        return new Promise((resolve) => {
            const onActivationComplete = (incident) => {
                this.isActivatingIncident = false;
                this.activeIncident = incident;

                const timeString = new Date().toLocaleString('en-US', {
                    month: 'short', day: 'numeric', year: 'numeric',
                    hour: 'numeric', minute: 'numeric', hour12: true
                });

                if (this.chatIncidentId) this.chatIncidentId.textContent = this.activeIncident.id;
                if (this.chatIncidentTime) this.chatIncidentTime.textContent = timeString;
                if (this.reportStatusBadge) {
                    this.reportStatusBadge.textContent = "Pending";
                    this.reportStatusBadge.style.backgroundColor = "rgba(239, 68, 68, 0.15)";
                    this.reportStatusBadge.style.color = "var(--danger)";
                }

                localStorage.setItem("alerto-active-incident", JSON.stringify(this.activeIncident));

                const catGrid = document.querySelector(".emergency-categories-grid");
                if (catGrid) catGrid.classList.add("has-selection");

                const sosMessage = `🚨 INCIDENT ACTIVATED<br>
Ticket Code: <b>${this.activeIncident.id}</b><br>
Your emergency request has been received.<br>
Keep this ticket number for reference.<br><br>
Your emergency location and details have been sent to the Command Center.<br>
For emergency validation, please provide:<br>
📸 Validation picture of the incident<br>
🎥 Validation video, if available<br>
Stay calm and provide clear updates.`;
                setTimeout(() => {
                    this.appendChatMessage("Command Center (Auto)", sosMessage, "incoming-bubble");
                }, 300);

                resolve(true);
            };

            const onActivationFail = () => {
                this.isActivatingIncident = false;
                this.activeIncident.status = "draft";
                this.activeIncident.has_sent_messages = false;
                localStorage.setItem("alerto-active-incident", JSON.stringify(this.activeIncident));
                resolve(false);
            };

            if (this.socket && this.socket.connected && this.isOnline) {
                let fired = false;
                const timer = setTimeout(() => {
                    if (!fired) {
                        fired = true;
                        onActivationFail();
                    }
                }, 20000);

                this.socket.emit('citizen-sos-report', this.activeIncident, (response) => {
                    if (fired) return;
                    fired = true;
                    clearTimeout(timer);
                    if (response && response.success && response.incident) {
                        onActivationComplete(response.incident);
                    } else {
                        onActivationFail();
                    }
                });
            } else if (this.isOnline) {
                fetch(`${SERVER_URL}/api/incidents`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(this.activeIncident)
                }).then(r => r.json()).then(res => {
                    if (res && res.success && res.incident) {
                        onActivationComplete(res.incident);
                    } else {
                        onActivationFail();
                    }
                }).catch(() => onActivationFail());
            } else {
                onActivationFail();
            }
        });
    }

    async uploadMediaAttachment(file, mediaType = 'image', retryClientMsgId = null) {
        if (!this.activeIncident || !file) return;

        // Ensure draft emergency is selected and activated
        if (this.activeIncident.status === "draft" && !this.activeIncident.has_sent_messages) {
            if (!this.activeIncident.category || this.activeIncident.category === 'draft') {
                this.appendChatMessage("System", "⚠️ Please select an emergency type first.", "incoming-bubble");
                return;
            }
        }

        const activated = await this.ensureIncidentActivated();
        if (!activated) {
            this.appendChatMessage("System", "Failed to activate emergency report. Please check your connection and retry.", "incoming-bubble");
            return;
        }

        const clientMessageId = retryClientMsgId || ('upload-' + Date.now() + '-' + Math.random().toString(36).substr(2, 8));
        this.seenMessageIds.add(clientMessageId);
        this.pendingUploadRetries[clientMessageId] = { file, mediaType };

        let bubbleWrap = retryClientMsgId ? document.getElementById(`msg-bubble-${clientMessageId}`) : null;
        const isVideo = mediaType === 'video';
        const localBlobUrl = URL.createObjectURL(file);
        const timestampMs = Date.now();

        if (!bubbleWrap) {
            bubbleWrap = document.createElement("div");
            bubbleWrap.id = `msg-bubble-${clientMessageId}`;
            bubbleWrap.className = "chat-message-bubble outgoing-bubble animate-bubble";

            const mediaTag = isVideo
                ? `<video id="video-${clientMessageId}" src="${localBlobUrl}" controls playsinline preload="metadata" style="max-width:280px; max-height:250px; border-radius:8px; display:block; background:#000;"></video>`
                : `<img id="img-${clientMessageId}" src="${localBlobUrl}" style="max-width:280px; max-height:250px; border-radius:8px; display:block;">`;

            bubbleWrap.innerHTML = `
                <div class="bubble-content no-padding" style="margin-right: 8px; min-width: 220px; max-width: 280px;">
                    ${mediaTag}
                    <div id="prog-box-${clientMessageId}" style="margin-top: 6px; padding: 6px 10px; background: rgba(15, 23, 42, 0.85); border-radius: 6px; font-size: 11px; color: #fff;">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                            <span id="prog-txt-${clientMessageId}" style="display:flex; align-items:center; gap:6px;">
                                <i class="fa-solid fa-spinner fa-spin" style="color: #60a5fa;"></i> Uploading ${isVideo ? 'video' : 'photo'}...
                            </span>
                            <span id="prog-pct-${clientMessageId}" style="font-weight: bold; color: #60a5fa;">0%</span>
                        </div>
                        <div style="width: 100%; height: 5px; background: rgba(255,255,255,0.2); border-radius: 3px; overflow: hidden;">
                            <div id="prog-bar-${clientMessageId}" style="width: 0%; height: 100%; background: #10b981; transition: width 0.15s ease;"></div>
                        </div>
                    </div>
                    <div id="err-box-${clientMessageId}" style="display: none; margin-top: 6px; padding: 6px 10px; background: rgba(239, 68, 68, 0.2); border: 1px solid #ef4444; border-radius: 6px; font-size: 11px; color: #fca5a5; justify-content: space-between; align-items: center;">
                        <span><i class="fa-solid fa-circle-exclamation"></i> Upload failed</span>
                        <button type="button" id="retry-btn-${clientMessageId}" style="background: #ef4444; color: white; border: none; border-radius: 4px; padding: 3px 8px; font-size: 11px; font-weight: bold; cursor: pointer;">Retry</button>
                    </div>
                    <div class="chat-timestamp" style="font-size: 10px; color: #94a3b8; text-align: right; margin-top: 5px;">
                        ${this.formatManilaTimestamp(timestampMs)}
                    </div>
                </div>
            `;
            this.dynamicChatFeed.appendChild(bubbleWrap);
            this.chatMessagesContainer.scrollTo({ top: this.chatMessagesContainer.scrollHeight, behavior: 'smooth' });
        } else {
            const progBox = document.getElementById(`prog-box-${clientMessageId}`);
            const errBox = document.getElementById(`err-box-${clientMessageId}`);
            const progBar = document.getElementById(`prog-bar-${clientMessageId}`);
            const progPct = document.getElementById(`prog-pct-${clientMessageId}`);
            if (progBox) progBox.style.display = 'block';
            if (errBox) errBox.style.display = 'none';
            if (progBar) progBar.style.width = '0%';
            if (progPct) progPct.textContent = '0%';
        }

        const xhr = new XMLHttpRequest();
        const fd = new FormData();
        fd.append('senderId', this.activeUser?.id || '0');
        fd.append('senderRole', 'Citizen App');
        fd.append('messageType', mediaType);
        fd.append('media', file);
        fd.append('clientMessageId', clientMessageId);

        xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
                const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
                const bar = document.getElementById(`prog-bar-${clientMessageId}`);
                const pct = document.getElementById(`prog-pct-${clientMessageId}`);
                if (bar) bar.style.width = `${percent}%`;
                if (pct) pct.textContent = `${percent}%`;
            }
        };

        const onFail = () => {
            const progBox = document.getElementById(`prog-box-${clientMessageId}`);
            const errBox = document.getElementById(`err-box-${clientMessageId}`);
            if (progBox) progBox.style.display = 'none';
            if (errBox) {
                errBox.style.display = 'flex';
                const retryBtn = document.getElementById(`retry-btn-${clientMessageId}`);
                if (retryBtn) {
                    retryBtn.onclick = (e) => {
                        e.preventDefault();
                        this.uploadMediaAttachment(file, mediaType, clientMessageId);
                    };
                }
            }
        };

        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    const res = JSON.parse(xhr.responseText);
                    if (res.success && res.message) {
                        const bar = document.getElementById(`prog-bar-${clientMessageId}`);
                        const pct = document.getElementById(`prog-pct-${clientMessageId}`);
                        const progBox = document.getElementById(`prog-box-${clientMessageId}`);
                        if (bar) bar.style.width = '100%';
                        if (pct) pct.textContent = '100%';

                        if (res.message.id) {
                            this.seenMessageIds.add(String(res.message.id));
                        }
                        delete this.pendingUploadRetries[clientMessageId];

                        const finalUrl = res.message.media_url ? (res.message.media_url.startsWith('http') ? res.message.media_url : `${SERVER_URL}${res.message.media_url}`) : null;
                        if (finalUrl) {
                            if (isVideo) {
                                const v = document.getElementById(`video-${clientMessageId}`);
                                if (v) {
                                    v.src = finalUrl;
                                    v.controls = true;
                                    v.playsInline = true;
                                    v.preload = "metadata";
                                }
                            } else {
                                const im = document.getElementById(`img-${clientMessageId}`);
                                if (im) im.src = finalUrl;
                            }
                        }

                        setTimeout(() => {
                            if (progBox) progBox.style.display = 'none';
                        }, 500);
                        return;
                    }
                } catch (parseErr) {
                    console.error("Upload response parse error:", parseErr);
                }
            }
            onFail();
        };

        xhr.onerror = () => onFail();
        xhr.ontimeout = () => onFail();

        xhr.open('POST', `${SERVER_URL}/api/incidents/${this.activeIncident.id}/messages`);
        xhr.send(fd);
    }

    handleMediaUpload(e) {
        const files = Array.from(e.target.files);
        if (files.length === 0) return;

        files.forEach(file => {
            const type = file.type.startsWith("image/") ? "image" : "video";
            this.uploadMediaAttachment(file, type);
        });

        e.target.value = "";
    }

    renderMediaPreviews() {
        if (this.attachments.length === 0) {
            this.previewsContainer.classList.add("hidden");
            this.previewsContainer.innerHTML = "";
            return;
        }

        this.previewsContainer.classList.remove("hidden");
        let html = '';
        this.attachments.forEach((att, idx) => {
            const mediaTag = att.type === "image"
                ? `<img src="${att.previewUrl}">`
                : `<video src="${att.previewUrl}" muted autoplay loop></video>`;

            html += `
                <div class="media-thumb-wrapper">
                    ${mediaTag}
                    <button class="media-thumb-remove-btn" onclick="mobileClient.removeAttachment(${idx})">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            `;
        });
        this.previewsContainer.innerHTML = html;
    }

    removeAttachment(idx) {
        this.attachments.splice(idx, 1);
        this.renderMediaPreviews();
    }

    async sendChatNotes() {
        const text = this.chatDetailsInput.value.trim();
        const hasAttachments = this.attachments.length > 0;

        if (!text && !hasAttachments) return;
        if (!this.activeIncident) return;

        // Validation: Must select an emergency type before sending the first message
        if (this.activeIncident.status === "draft" && !this.activeIncident.has_sent_messages) {
            if (!this.activeIncident.category || this.activeIncident.category === 'draft') {
                this.appendChatMessage("System", "⚠️ Please select an emergency type first.", "incoming-bubble");
                return;
            }
        }

        this.chatDetailsInput.value = "";
        this.chatSendBtn.disabled = true;

        const attachmentsToSend = [...this.attachments];
        if (attachmentsToSend.length > 0) {
            this.attachments = [];
            this.renderMediaPreviews();
        }

        const activated = await this.ensureIncidentActivated();
        if (!activated) {
            this.chatSendBtn.disabled = false;
            this.appendChatMessage("System", "Message failed to send. Network error. Please try again.", "incoming-bubble");
            return;
        }

        // Send text message
        if (text) {
            const clientMsgId = 'txt-' + Date.now() + '-' + Math.random().toString(36).substr(2, 7);
            this.seenMessageIds.add(clientMsgId);
            this.appendChatMessage("You", text, "outgoing-bubble", Date.now(), this.activeUser?.profile_image, this.activeUser?.gender);

            const fd = new FormData();
            fd.append('senderId', this.activeUser?.id || '0');
            fd.append('senderRole', 'Citizen App');
            fd.append('messageType', 'text');
            fd.append('messageContent', text);
            fd.append('clientMessageId', clientMsgId);

            try {
                await fetch(`${SERVER_URL}/api/incidents/${this.activeIncident.id}/messages`, {
                    method: 'POST',
                    body: fd
                });
            } catch (e) {
                console.error("Text message send error", e);
            }
        }

        // Upload any queued attachments
        for (const att of attachmentsToSend) {
            if (att.file) {
                await this.uploadMediaAttachment(att.file, att.type || 'image');
            }
        }

        this.chatSendBtn.disabled = false;
    }

    async postMessagesAndMedia(text, attachments) {
        if (!this.activeIncident || !this.activeIncident.id) return;
        if (text) {
            const clientMsgId = 'txt-' + Date.now() + '-' + Math.random().toString(36).substr(2, 7);
            this.seenMessageIds.add(clientMsgId);
            const fd = new FormData();
            fd.append('senderId', this.activeUser?.id || '0');
            fd.append('senderRole', 'Citizen App');
            fd.append('messageType', 'text');
            fd.append('messageContent', text);
            fd.append('clientMessageId', clientMsgId);
            try {
                await fetch(`${SERVER_URL}/api/incidents/${this.activeIncident.id}/messages`, {
                    method: 'POST',
                    body: fd
                });
            } catch (e) { console.error("Message send error", e); }
        }
        for (const att of attachments) {
            if (!att.file) continue;
            await this.uploadMediaAttachment(att.file, att.type || 'image');
        }
    }

    updateSOSCategory(cat) {
        if (!this.activeIncident) return;
        this.activeIncident.category = cat;
        this.appendChatMessage("You", `Selected Emergency: ${cat.toUpperCase()}`, "outgoing-bubble", Date.now(), this.activeUser?.profile_image, this.activeUser?.gender);

        localStorage.setItem("alerto-active-incident", JSON.stringify(this.activeIncident));

        // If draft, autosave updated category to backend without submitting
        if (this.activeIncident.status === "draft" && this.isOnline) {
            this.saveDraftToServer();
        }

        // Only broadcast if active and already has an ID
        if (this.activeIncident.status !== "draft" && this.activeIncident.status !== "requesting_id" && this.socket && this.socket.connected && this.isOnline) {
            this.socket.emit('citizen-sos-report', this.activeIncident);
        }
    }

    async saveDraftToServer() {
        if (!this.activeIncident || this.activeIncident.status !== "draft" || !this.activeUser) return;
        try {
            const res = await fetch(`${SERVER_URL}/api/incidents/draft`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    reporterId: this.activeUser.id,
                    reporterPhone: this.activeUser.phone,
                    lat: this.activeIncident.lat || this.gps.lat,
                    lng: this.activeIncident.lng || this.gps.lng,
                    barangay: this.activeIncident.barangay || this._resolvedBarangay || (window.BarangayService && window.BarangayService.findPozorrubioBarangay ? window.BarangayService.findPozorrubioBarangay(this.gps.lat, this.gps.lng)?.name : null) || this.activeUser.barangay || null,
                    reporter: this.activeUser.name,
                    category: this.activeIncident.category || null,
                    details: this.activeIncident.details,
                    createdAt: this.activeIncident.createdAt,
                    forceNew: !!this.activeIncident.forceNew
                })
            });
            if (!res.ok) return;
            let data = null;
            try {
                data = await res.json();
            } catch (_) {}
            if (data && data.success && data.incident) {
                this.activeIncident.category = data.incident.category;
                this.activeIncident.isOffline = false;
                if (this.chatIncidentTime && this.chatIncidentTime.textContent === "Connecting...") {
                    this.chatIncidentTime.textContent = "Not Sent";
                }
                localStorage.setItem("alerto-active-incident", JSON.stringify(this.activeIncident));
            }
        } catch (err) {
            console.warn("Draft autosave background sync warning:", err);
        }
    }

    updateSOSLocationOnServer() {
        if (!this.activeIncident) return;
        this.activeIncident.lat = this.gps.lat;
        this.activeIncident.lng = this.gps.lng;

        if (this.activeIncident.status !== "draft" && this.activeIncident.status !== "requesting_id" && this.socket && this.socket.connected && this.isOnline) {
            this.socket.emit('citizen-sos-report', this.activeIncident);
        }
    }

    getAvatarHtml(profileImage, gender) {
        if (profileImage && profileImage.trim() !== '') {
            const url = profileImage.startsWith('http') ? profileImage : `${SERVER_URL}${profileImage}`;
            return `<img src="${url}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover; box-shadow: 0 2px 5px rgba(0,0,0,0.1); flex-shrink: 0;" />`;
        }
        const g = (gender || '').toLowerCase();
        let color = '#ced4da';
        if (g === 'male') color = '#4dabf7';
        else if (g === 'female') color = '#f06595';
        
        return `<div style="width: 32px; height: 32px; border-radius: 50%; background: ${color}; display: flex; justify-content: center; align-items: center; box-shadow: 0 2px 5px rgba(0,0,0,0.1); flex-shrink: 0;">
            <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" style="width: 100%; height: 100%; border-radius: 50%;"><circle cx="50" cy="50" r="50" fill="${color}"/><circle cx="50" cy="40" r="18" fill="#fff"/><path d="M22 90 Q50 55 78 90" stroke="#fff" stroke-width="8" fill="none" stroke-linecap="round"/></svg>
        </div>`;
    }

    appendMediaMessageBubble(att, sender = "You", bubbleClass = "outgoing-bubble", timestampMs = Date.now(), profileImage = null, gender = null) {
        const wrap = document.createElement("div");
        wrap.className = `chat-message-bubble ${bubbleClass} animate-bubble`;

        // Format timestamp in Asia/Manila
        const optionsDate = { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit' };
        const optionsTime = { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true };
        const d = new Date(timestampMs);
        const dateStr = new Intl.DateTimeFormat('en-US', optionsDate).format(d);
        const timeStr = new Intl.DateTimeFormat('en-US', optionsTime).format(d);
        const formattedTimestamp = `${dateStr} • ${timeStr}`;

        const isVideo = att.type === "video";
        const mediaTag = isVideo
            ? `<video src="${att.data}" controls playsinline preload="metadata" style="max-width:280px; max-height:250px; border-radius:8px; display:block; background:#000;"></video>`
            : `<img src="${att.data}" style="max-width:280px; max-height:250px; border-radius:8px; display:block;">`;

        const isBarangay = String(sender).startsWith('Barangay');
        const isOfficial = isBarangay || (sender === "System" || sender === "Command Center" || sender === "Command Center (Auto)" || sender === "Admin" || sender === "Administrator" || sender === "Admin User" || sender === "ALERTOPOZ");
        const displayTitle = isBarangay ? sender : "alertopoz";

        if (isOfficial && bubbleClass !== 'outgoing-bubble') {
            // Apply special ALERTOPOZ UI layout
            wrap.innerHTML = `
                <div style="display: flex; gap: 10px; align-items: flex-start; max-width: 90%;">
                    <div style="display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; background: white; border-radius: 50%; box-shadow: 0 2px 5px rgba(0,0,0,0.1); flex-shrink: 0; color: #1e3a8a; position: relative;">
                        <i class="fa-solid fa-headset" style="font-size: 22px;"></i>
                        <span style="font-size: 9px; font-weight: 900; position: absolute; margin-top: -3px; color: white; background: #e11d48; padding: 0 4px; border-radius: 4px;">SOS</span>
                    </div>
                    <div style="display: flex; flex-direction: column;">
                        <span style="font-weight: 800; font-size: 14px; margin-bottom: 2px; color: #000; letter-spacing: -0.3px;">${displayTitle}</span>
                        <div class="bubble-content no-padding" style="border-radius: 0 16px 16px 16px; word-break: break-word; min-width: 250px; max-width: 100%;">
                            ${mediaTag}
                            <div class="chat-timestamp" style="font-size: 10px; color: #64748b; text-align: left; margin-top: 5px;">
                                ${formattedTimestamp}
                            </div>
                        </div>
                    </div>
                </div>
            `;
            wrap.className = `chat-message-bubble animate-bubble`; // Remove default bubble padding/styling
            wrap.style.alignSelf = 'flex-start';
            wrap.style.padding = '0';
            wrap.style.background = 'transparent';
            wrap.style.boxShadow = 'none';
        } else {
            const isOutgoing = bubbleClass === "outgoing-bubble";
            const avatarHtml = this.getAvatarHtml(profileImage, gender);
            wrap.innerHTML = isOutgoing ? `
                <div class="bubble-content no-padding" style="margin-right: 8px;">
                    <p style="margin:0">${sender && sender !== 'You' ? `<strong>${sender}:</strong><br>` : ''}</p>
                    ${mediaTag}
                    <div class="chat-timestamp" style="font-size: 10px; color: #94a3b8; text-align: right; margin-top: 5px;">
                        ${formattedTimestamp}
                    </div>
                </div>
            ` : `
                <div style="align-self: flex-end;">${avatarHtml}</div>
                <div class="bubble-content no-padding" style="margin-left: 8px;">
                    <p style="margin:0">${sender && sender !== 'You' ? `<strong>${sender}:</strong><br>` : ''}</p>
                    ${mediaTag}
                    <div class="chat-timestamp" style="font-size: 10px; color: #94a3b8; text-align: right; margin-top: 5px;">
                        ${formattedTimestamp}
                    </div>
                </div>
            `;
        }

        this.dynamicChatFeed.appendChild(wrap);
        this.chatMessagesContainer.scrollTo({ top: this.chatMessagesContainer.scrollHeight, behavior: 'smooth' });
    }

    appendChatMessage(sender, text, bubbleClass, timestampMs = Date.now(), profileImage = null, gender = null) {
        const wrap = document.createElement("div");
        wrap.className = `chat-message-bubble ${bubbleClass} animate-bubble`;

        // Format timestamp in Asia/Manila
        const optionsDate = { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit' };
        const optionsTime = { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true };
        const d = new Date(timestampMs);
        const dateStr = new Intl.DateTimeFormat('en-US', optionsDate).format(d);
        const timeStr = new Intl.DateTimeFormat('en-US', optionsTime).format(d);
        const formattedTimestamp = `${dateStr} • ${timeStr}`;

        const isBarangay = String(sender).startsWith('Barangay');
        const isOfficial = isBarangay || (sender === "System" || sender === "Command Center" || sender === "Command Center (Auto)" || sender === "Admin" || sender === "Administrator" || sender === "Admin User" || sender === "ALERTOPOZ");
        const displayTitle = isBarangay ? sender : "alertopoz";

        if (isOfficial && bubbleClass !== 'outgoing-bubble') {
            // Apply special ALERTOPOZ UI layout
            wrap.innerHTML = `
                <div style="display: flex; gap: 10px; align-items: flex-start; max-width: 90%;">
                    <div style="display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; background: white; border-radius: 50%; box-shadow: 0 2px 5px rgba(0,0,0,0.1); flex-shrink: 0; color: #1e3a8a; position: relative;">
                        <i class="fa-solid fa-headset" style="font-size: 22px;"></i>
                        <span style="font-size: 9px; font-weight: 900; position: absolute; margin-top: -3px; color: white; background: #e11d48; padding: 0 4px; border-radius: 4px;">SOS</span>
                    </div>
                    <div style="display: flex; flex-direction: column;">
                        <span style="font-weight: 800; font-size: 14px; margin-bottom: 2px; color: #000; letter-spacing: -0.3px;">${displayTitle}</span>
                        <div class="bubble-content" style="background-color: #a4b9c9; color: #1e293b; border-radius: 0 16px 16px 16px; padding: 12px 16px; box-shadow: 0 2px 5px rgba(0,0,0,0.1); word-break: break-word; min-width: 250px; max-width: 100%;">
                            <p style="margin: 0;">${text}</p>
                            <div class="chat-timestamp" style="font-size: 10px; color: #64748b; text-align: left; margin-top: 5px;">
                                ${formattedTimestamp}
                            </div>
                        </div>
                    </div>
                </div>
            `;
            wrap.className = `chat-message-bubble animate-bubble`; // Remove default bubble padding/styling
            wrap.style.alignSelf = 'flex-start';
            wrap.style.padding = '0';
            wrap.style.background = 'transparent';
            wrap.style.boxShadow = 'none';
        } else {
            const isOutgoing = bubbleClass === "outgoing-bubble";
            const avatarHtml = this.getAvatarHtml(profileImage, gender);
            wrap.innerHTML = isOutgoing ? `
                <div class="bubble-content" style="margin-right: 8px;">
                    <p>${sender && sender !== 'You' ? `<strong>${sender}:</strong><br>` : ''}${text}</p>
                    <div class="chat-timestamp" style="font-size: 10px; color: #94a3b8; text-align: right; margin-top: 5px;">
                        ${formattedTimestamp}
                    </div>
                </div>
            ` : `
                <div style="align-self: flex-end;">${avatarHtml}</div>
                <div class="bubble-content" style="margin-left: 8px;">
                    <p>${sender && sender !== 'You' ? `<strong>${sender}:</strong><br>` : ''}${text}</p>
                    <div class="chat-timestamp" style="font-size: 10px; color: #94a3b8; text-align: right; margin-top: 5px;">
                        ${formattedTimestamp}
                    </div>
                </div>
            `;
        }

        this.dynamicChatFeed.appendChild(wrap);
        this.chatMessagesContainer.scrollTo({ top: this.chatMessagesContainer.scrollHeight, behavior: 'smooth' });
    }

    // Interactive Audio & Video Calls Simulation
    startCall(type) {
        this.isCallActive = true;
        this.callDuration = 0;
        this.callTimerLabel.textContent = "00:00";
        this.callOverlay.classList.remove("hidden");

        if (type === "video") {
            this.callTypeTitle.textContent = "Emergency Video Call";
            this.callVideoGrid.classList.remove("hidden");
            this.callVoiceProfile.classList.add("hidden");
            this.voiceWaves.classList.add("hidden");
        } else {
            this.callTypeTitle.textContent = "Emergency Voice Call";
            this.callVoiceProfile.classList.remove("hidden");
            this.callVideoGrid.classList.add("hidden");
            this.voiceWaves.classList.remove("hidden");
        }

        this.callConnectionStatus.textContent = "Connecting to Pozorrubio Command Center...";
        this.playTone(660, 0.2);

        // Emit call ringing state to dispatcher
        if (this.socket && this.socket.connected) {
            this.socket.emit('citizen-call-status-change', {
                reporter: this.activeUser ? this.activeUser.name : "Carlo Nimer",
                phone: this.activeUser ? this.activeUser.phone : "09123456789",
                status: 'ringing',
                type: type
            });
        }

        // Set a timeout for 25 seconds of no answer (simulate timeout)
        this.callTimeout = setTimeout(() => {
            this.callConnectionStatus.textContent = "Line Busy (No Answer)";
            this.playTone(220, 0.35);
            setTimeout(() => {
                this.endCall(true);
            }, 2000);
        }, 25000);
    }

    establishCallConnection() {
        // Clear busy timeout
        clearTimeout(this.callTimeout);
        this.callConnectionStatus.textContent = "Call Connected (Secure line)";
        this.playTone(880, 0.15);

        if (this.callTypeTitle.textContent.includes("Video")) {
            this.voiceWaves.classList.add("hidden");
        } else {
            this.voiceWaves.classList.remove("hidden");
        }

        // Start clock
        clearInterval(this.callTimer);
        this.callTimer = setInterval(() => {
            this.callDuration++;
            const mins = String(Math.floor(this.callDuration / 60)).padStart(2, '0');
            const secs = String(this.callDuration % 60).padStart(2, '0');
            this.callTimerLabel.textContent = `${mins}:${secs}`;
        }, 1000);
    }

    endCall(notifyServer = true) {
        if (!this.isCallActive) return;

        clearTimeout(this.callTimeout);
        clearInterval(this.callTimer);
        this.isCallActive = false;

        this.callOverlay.classList.add("hidden");

        const mins = String(Math.floor(this.callDuration / 60)).padStart(2, '0');
        const secs = String(this.callDuration % 60).padStart(2, '0');
        const durationStr = `${mins}:${secs}`;

        // Emit call ended state to dispatcher if triggered locally
        if (notifyServer && this.socket && this.socket.connected) {
            this.socket.emit('citizen-call-status-change', {
                reporter: this.activeUser ? this.activeUser.name : "Carlo Nimer",
                phone: this.activeUser ? this.activeUser.phone : "09123456789",
                status: 'ended',
                type: this.callTypeTitle.textContent.includes("Video") ? "video" : "audio"
            });
        }

        this.appendChatMessage("System", `Call ended. Duration: ${durationStr}`, "incoming-bubble");
        this.playTone(330, 0.3);
    }

    syncActiveIncidentStatus() {
        const banner = document.getElementById("banner-active-emergency");
        if (!this.activeIncident || ["closed", "resolved", "cancelled"].includes(this.activeIncident.status) || this.isBannerDismissed) {
            if (banner) banner.classList.add("hidden");
        } else {
            if (banner) {
                banner.classList.remove("hidden");
                const bannerText = banner.querySelector(".banner-text span");
                if (bannerText) {
                    const cat = (this.activeIncident.category && this.activeIncident.category !== 'draft') ? ` (${this.activeIncident.category.toUpperCase()})` : '';
                    bannerText.textContent = this.activeIncident.status === "draft" ? `Draft Emergency Exists${cat}` : `Emergency Session Active${cat}`;
                }
            }
        }
        
        if (!this.activeIncident) return;
        this.reportStatusBadge.textContent = this.activeIncident.status;

        // Display category badge next to ticket ID
        const catBadge = document.getElementById("chat-incident-category-badge");
        if (catBadge) {
            const cat = (this.activeIncident.category && this.activeIncident.category !== 'draft') ? this.activeIncident.category : this.selectedCategory;
            if (cat && this.activeIncident.status !== 'draft') {
                catBadge.style.display = "inline-flex";
                catBadge.textContent = cat.toUpperCase();
                const catLower = cat.toLowerCase();
                if (catLower === 'police') {
                    catBadge.style.background = '#dbeafe';
                    catBadge.style.color = '#1d4ed8';
                    catBadge.style.border = '1px solid #93c5fd';
                } else if (catLower === 'medical') {
                    catBadge.style.background = '#fee2e2';
                    catBadge.style.color = '#dc2626';
                    catBadge.style.border = '1px solid #fca5a5';
                } else if (catLower === 'fire') {
                    catBadge.style.background = '#ffedd5';
                    catBadge.style.color = '#c2410c';
                    catBadge.style.border = '1px solid #fdba74';
                } else if (catLower === 'barangay') {
                    catBadge.style.background = '#d1fae5';
                    catBadge.style.color = '#047857';
                    catBadge.style.border = '1px solid #6ee7b7';
                } else if (catLower === 'road_crash') {
                    catBadge.style.background = '#fef3c7';
                    catBadge.style.color = '#b45309';
                    catBadge.style.border = '1px solid #fcd34d';
                } else {
                    catBadge.style.background = '#f1f5f9';
                    catBadge.style.color = '#334155';
                    catBadge.style.border = '1px solid #cbd5e1';
                }
            } else {
                catBadge.style.display = "none";
            }
        }

        // Hide SOS trigger button and categories if already dispatched
        const sosGrid = document.querySelector(".chat-category-grid");
        if (this.activeIncident.status !== "draft") {
            if (sosGrid) sosGrid.style.display = "none";
            if (this.btnTriggerSosAlert) this.btnTriggerSosAlert.style.display = "none";
            
            // If command center marked it resolved/cancelled, force close session unless user is manually doing it
            if (this.activeIncident.status === "resolved" || this.activeIncident.status === "cancelled" || this.activeIncident.status === "closed") {
                if (!this._closingIncident) {
                    this._closingIncident = true;
                    this.appendChatMessage("System", `Incident has been marked as ${this.activeIncident.status} by the command center. Session will end shortly.`, "incoming-bubble");
                    setTimeout(() => {
                        this.activeIncident = null;
                        localStorage.removeItem("alerto-active-incident");
                        this._closingIncident = false;
                        this.transitionAppState("homepage");
                    }, 3000);
                }
            }
        } else {
            if (sosGrid) sosGrid.style.display = "";
            if (this.btnTriggerSosAlert) this.btnTriggerSosAlert.style.display = "";
            if (this.btnChatOptClose) this.btnChatOptClose.style.display = "";
            if (this.btnIncidentOptions) this.btnIncidentOptions.style.display = "";
        }

        if (this.activeIncident.status === "enroute") {
            this.reportStatusBadge.style.backgroundColor = "rgba(255, 149, 0, 0.15)";
            this.reportStatusBadge.style.color = "#ff9500";
        } else if (this.activeIncident.status === "resolved") {
            this.reportStatusBadge.style.backgroundColor = "rgba(52, 168, 83, 0.15)";
            this.reportStatusBadge.style.color = "#34a853";
            this.appendChatMessage("System", "Emergency marked as RESOLVED by command center.", "incoming-bubble");
            this.clearResponderTracking();
        } else if (this.activeIncident.status === "cancelled") {
            this.reportStatusBadge.style.backgroundColor = "rgba(239, 68, 68, 0.15)";
            this.reportStatusBadge.style.color = "#ef4444";
            this.appendChatMessage("System", "Emergency marked as CANCELLED.", "incoming-bubble");
            this.clearResponderTracking();
        }
    }

    async closeIncidentFlow() {
        if (!this.activeIncident) return;

        // Prevent closing already cancelled/resolved incidents but allow user to exit to homepage
        if (this.activeIncident.status === "cancelled" || this.activeIncident.status === "resolved" || this.activeIncident.status === "closed") {
            this.activeIncident = null;
            localStorage.removeItem("alerto-active-incident");
            this._closingIncident = false;
            this.transitionAppState("homepage");
            return;
        }

        // Prevent double-click: if already processing, ignore
        if (this._closingIncident) return;
        this._closingIncident = true;

        // CASE A: Draft with no interaction — close immediately without passcode
        if (!this.activeIncident.id || this.activeIncident.id === 'draft' ||
            (this.activeIncident.status === "draft" && !this.activeIncident.has_sent_messages)) {
            this.activeIncident.status = "cancelled";
            this.activeIncident.cancelledAt = Date.now();
            localStorage.removeItem("alerto-active-incident");
            this.appendChatMessage("System", "Incident cancelled.", "incoming-bubble");
            setTimeout(() => {
                this.activeIncident = null;
                this._closingIncident = false;
                this.transitionAppState("homepage");
            }, 1200);
            return;
        }

        // CASE B: Active incident — call backend to determine if passcode needed
        try {
            const res = await fetch(`${SERVER_URL}/api/incidents/${this.activeIncident.id}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: this.activeUser.id, phone: this.activeUser.phone })
            });
            const data = await res.json();

            if (res.ok && data.success) {
                // Backend closed it immediately (no passcode required / user has no passcode set)
                this.activeIncident.status = "cancelled";
                this.syncActiveIncidentStatus();
                this.appendChatMessage("System", "✅ Incident Cancelled\nYour incident has been successfully closed.", "incoming-bubble");

                // Hide options button
                if (this.btnIncidentOptions) this.btnIncidentOptions.style.display = "none";

                setTimeout(() => {
                    this.activeIncident = null;
                    localStorage.removeItem("alerto-active-incident");
                    this._closingIncident = false;
                    this.transitionAppState("homepage");
                }, 2500);
            } else if (res.status === 401 && data.passcodeRequired) {
                // Backend requires a passcode to cancel this active incident.
                this._closingIncident = false;
                this.promptPasscodeForClose();
            } else {
                this._closingIncident = false;
                if (res.status === 400 && data.error && data.error.includes("already")) {
                    this.activeIncident = null;
                    localStorage.removeItem("alerto-active-incident");
                    this.transitionAppState("homepage");
                } else {
                    this.appendChatMessage("System", `❌ ${data.error || "Failed to close incident."}`, "incoming-bubble");
                }
            }
        } catch (e) {
            console.error("Error closing incident:", e);
            this._closingIncident = false;
            this.appendChatMessage("System", "❌ Network error. Please try again.", "incoming-bubble");
        }
    }

    promptPasscodeForClose() {
        const modal = document.getElementById("modal-verify-close");
        if (!modal) return;
        modal.classList.remove("hidden");

        const input = document.getElementById("input-verify-close");
        const btnConfirm = document.getElementById("btn-confirm-close");
        const btnCancel = document.getElementById("btn-cancel-close");
        const errorText = document.getElementById("verify-close-error");

        input.value = "";
        errorText.classList.add("hidden");
        btnConfirm.disabled = false;
        btnConfirm.textContent = "Confirm Close Incident";

        // Focus input for quick typing
        setTimeout(() => input.focus(), 100);

        const cleanup = () => {
            modal.classList.add("hidden");
            btnCancel.onclick = null;
            btnConfirm.onclick = null;
            input.onkeydown = null;
        };

        const handleCancel = () => {
            cleanup();
        };

        const handleEnter = (e) => {
            if (e.key === "Enter") handleConfirm();
        };

        const handleConfirm = async () => {
            const pass = input.value.trim();
            if (!pass) {
                errorText.textContent = "Please enter your passcode.";
                errorText.classList.remove("hidden");
                return;
            }

            // Loading state — disable button to prevent double-click
            btnConfirm.disabled = true;
            btnConfirm.textContent = "Verifying...";
            errorText.classList.add("hidden");

            try {
                const res = await fetch(`${SERVER_URL}/api/incidents/${this.activeIncident.id}/cancel`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userId: this.activeUser.id, phone: this.activeUser.phone, passcode: pass })
                });
                const data = await res.json();

                if (res.ok && data.success) {
                    cleanup();

                    this.activeIncident.status = "cancelled";
                    this.syncActiveIncidentStatus();

                    // Hide options button
                    if (this.btnIncidentOptions) this.btnIncidentOptions.style.display = "none";

                    this.appendChatMessage("System", "✅ Incident Cancelled\nYour incident has been successfully closed.", "incoming-bubble");

                    // Wait, then go back to homepage
                    setTimeout(() => {
                        this.activeIncident = null;
                        localStorage.removeItem("alerto-active-incident");
                        this._closingIncident = false;
                        this.transitionAppState("homepage");
                    }, 2500);
                } else {
                    if (res.status === 400 && data.error && data.error.includes("already")) {
                        cleanup();
                        this.activeIncident = null;
                        localStorage.removeItem("alerto-active-incident");
                        this.transitionAppState("homepage");
                        return;
                    }
                    // Wrong passcode or other error — stay on modal
                    errorText.textContent = data.error || "Incorrect passcode. Please try again.";
                    errorText.classList.remove("hidden");
                    btnConfirm.disabled = false;
                    btnConfirm.textContent = "Confirm Close Incident";
                    input.value = "";
                    input.focus();
                }
            } catch (e) {
                console.error("Passcode verification error:", e);
                errorText.textContent = "Network error verifying passcode. Please try again.";
                errorText.classList.remove("hidden");
                btnConfirm.disabled = false;
                btnConfirm.textContent = "Confirm Close Incident";
            }
        };

        btnCancel.onclick = handleCancel;
        btnConfirm.onclick = handleConfirm;
        input.onkeydown = handleEnter;
    }

    async savePasscode() {
        if (!this.activeUser) return;
        const isCurPasscodeVisible = document.getElementById("current-passcode-container").style.display === "block";
        const cur = document.getElementById("input-current-passcode").value;
        const newPass = document.getElementById("input-new-passcode").value;
        const confirmPass = document.getElementById("input-confirm-passcode").value;

        if (isCurPasscodeVisible && !cur) {
            alert("Current passcode is required.");
            return;
        }

        if (!newPass || !confirmPass) {
            alert("Please enter and confirm your new passcode.");
            return;
        }

        if (newPass !== confirmPass) {
            alert("New passcodes do not match.");
            return;
        }

        if (!/^\d{4,6}$/.test(newPass)) {
            alert("Passcode must be a 4 to 6 digit number.");
            return;
        }

        // Add spinner to button
        const originalText = this.btnSavePasscode.innerHTML;
        this.btnSavePasscode.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
        this.btnSavePasscode.disabled = true;

        try {
            const res = await fetch(`${SERVER_URL}/api/user/passcode`, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    id: this.activeUser.id,
                    currentPasscode: cur,
                    newPasscode: newPass
                })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                this.activeUser.hasPasscode = true;
                this.activeUser.passcode = "SET"; // Legacy compatibility
                localStorage.setItem("alerto-user", JSON.stringify(this.activeUser));
                if (this.modalPasscode) this.modalPasscode.classList.add("hidden");
                if (isCurPasscodeVisible) {
                    alert("Passcode updated successfully!");
                } else {
                    alert("Passcode created successfully.");
                }
            } else {
                alert(data.error || "Failed to save passcode");
            }
        } catch (e) {
            alert("Error saving passcode");
        } finally {
            this.btnSavePasscode.innerHTML = originalText;
            this.btnSavePasscode.disabled = false;
        }
    }

    syncResponderStatus(responder) {
        if (!this.activeIncident || this.activeIncident.assignedUnit !== responder.id) return;

        this.assignedResponderUnit = responder;
        this.responderStatusText.textContent = `${responder.name} En Route`;
        this.responderStatusDot.className = "status-dot-green";

        this.appendChatMessage("System", `Responder dispatched: ${responder.name} is on the way.`, "incoming-bubble");
    }

    updateResponderLiveMarker(id, lat, lng) {
        if (!this.consoleMap) return;

        if (this.responderMarker) {
            this.responderMarker.setLatLng([lat, lng]);
        } else {
            const vehicleIcon = L.divIcon({
                className: 'vehicle-marker-chat',
                html: '<div style="background-color:#34a853; border:2px solid #fff; border-radius:50%; width:16px; height:16px; box-shadow:0 0 8px rgba(52,168,83,0.8); display:flex; align-items:center; justify-content:center;"><i class="fa-solid fa-truck-medical" style="color:white; font-size:9px;"></i></div>',
                iconSize: [16, 16]
            });
            this.responderMarker = L.marker([lat, lng], { icon: vehicleIcon }).addTo(this.consoleMap);
        }

        const bounds = L.latLngBounds([this.gps, [lat, lng]]);
        this.consoleMap.fitBounds(bounds, { padding: [30, 30] });
    }

    clearResponderTracking() {
        this.responderStatusText.textContent = "No active responder";
        this.responderStatusDot.className = "status-dot-grey";

        if (this.responderMarker && this.consoleMap) {
            this.consoleMap.removeLayer(this.responderMarker);
            this.responderMarker = null;
        }
        this.assignedResponderUnit = null;
    }

    receiveBroadcastAlert(broadcast) {
        this.pushToastHeader.textContent = broadcast.title;
        this.pushToastBody.textContent = broadcast.message;
        this.pushToast.classList.remove("hidden");

        if (this.hardwareAlarmInterval) {
            clearInterval(this.hardwareAlarmInterval);
        }

        const triggerAlarms = () => {
            if (navigator.vibrate) navigator.vibrate([1000, 500, 1000, 500]);
            
            if ('speechSynthesis' in window) {
                // Read the actual broadcast message out loud
                const textToSpeak = `${broadcast.title}. ${broadcast.message}`;
                const utterance = new SpeechSynthesisUtterance(textToSpeak);
                // Optional: set a local voice if preferred, e.g. Tagalog/Filipino if available
                utterance.lang = 'tl-PH'; 
                utterance.rate = 0.95;
                utterance.pitch = 1.1;
                utterance.volume = 1.0;
                
                // Only speak if not already speaking to prevent queuing up hundreds of overlapping voices
                if (!window.speechSynthesis.speaking) {
                    window.speechSynthesis.speak(utterance);
                }
            }
            
            if (typeof this.playEmergencySiren === 'function') {
                this.playEmergencySiren();
            }
        };

        triggerAlarms();
        // The siren lasts ~1.2s, speech could take longer. Interval at 4.5s is fine since speech has a lock above.
        this.hardwareAlarmInterval = setInterval(triggerAlarms, 4500); 

        const alerts = JSON.parse(localStorage.getItem("poz_broadcasts_history")) || [];
        alerts.unshift(broadcast);
        localStorage.setItem("poz_broadcasts_history", JSON.stringify(alerts));

        this.syncBroadcastsFeed();
    }

    syncBroadcastsFeed() {
        const alerts = JSON.parse(localStorage.getItem("poz_broadcasts_history")) || [];

        if (alerts.length > 0) {
            this.alertsBadgeHome.textContent = alerts.length;
            this.alertsBadgeHome.classList.remove("hidden");
        } else {
            this.alertsBadgeHome.classList.add("hidden");
        }

        if (alerts.length === 0) {
            this.alertsHistoryContainer.innerHTML = `
                <div class="empty-placeholder-sheet">
                    <i class="fa-solid fa-bell-slash"></i>
                    <p>No active broadcast alerts received in this session yet.</p>
                </div>
            `;
            return;
        }

        let html = '';
        alerts.forEach(b => {
            const dateObj = new Date(b.timestamp);
            const time = dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const date = dateObj.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
            const dateTime = `${date} • ${time}`;
            const fakeDist = this.getHaversineDistance(this.gps.lat, this.gps.lng, 16.1114, 120.5482) + 2.5;

            html += `
                <div class="broadcast-alert-card-sheet">
                    <div class="alert-thumbnail-box">
                        <i class="fa-solid fa-triangle-exclamation"></i>
                    </div>
                    <div class="alert-content-details">
                        <div class="alert-title-row">
                            <h4>${b.title}</h4>
                            <span class="alert-time-muted">${dateTime}</span>
                        </div>
                        <p class="alert-desc-text">${b.message}</p>
                        <div class="alert-footer-stats">
                            <span class="alert-loc-dist">📍 ${fakeDist.toFixed(2)} km away</span>
                            <button class="alert-update-btn-blue"><i class="fa-solid fa-arrows-rotate"></i> Update</button>
                        </div>
                    </div>
                </div>
            `;
        });
        this.alertsHistoryContainer.innerHTML = html;
    }

    syncOfflineQueue() {
        const queue = JSON.parse(localStorage.getItem("poz_offline_queue")) || [];
        if (queue.length === 0 || !this.socket || !this.socket.connected) return;

        console.log(`Syncing ${queue.length} offline reports...`);
        queue.forEach((report, idx) => {
            setTimeout(() => {
                this.socket.emit('citizen-sos-report', report);
            }, idx * 500);
        });

        setTimeout(() => {
            localStorage.setItem("poz_offline_queue", JSON.stringify([]));
            this.playTone(880, 0.1);
            setTimeout(() => this.playTone(1320, 0.15), 120);
        }, queue.length * 500);
    }

    getHaversineDistance(lat1, lon1, lat2, lon2) {
        const R = 6371;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }

    playTone(freq, duration) {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();

            osc.frequency.value = freq;
            osc.type = 'sine';

            gain.gain.setValueAtTime(0.08, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);

            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.start();
            osc.stop(ctx.currentTime + duration);
        } catch (e) { }
    }

    playEmergencySiren() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const siren = (base, target, delay) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();

                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(base, ctx.currentTime + delay);
                osc.frequency.linearRampToValueAtTime(target, ctx.currentTime + delay + 0.3);
                osc.frequency.linearRampToValueAtTime(base, ctx.currentTime + delay + 0.6);

                gain.gain.setValueAtTime(0.0, ctx.currentTime + delay);
                gain.gain.linearRampToValueAtTime(0.08, ctx.currentTime + delay + 0.05);
                gain.gain.linearRampToValueAtTime(0.0, ctx.currentTime + delay + 0.6);

                osc.connect(gain);
                gain.connect(ctx.destination);

                osc.start(ctx.currentTime + delay);
                osc.stop(ctx.currentTime + delay + 0.6);
            };

            siren(600, 900, 0);
            siren(600, 900, 0.65);
        } catch (e) { }
    }

    async loadHistory() {
        if (!this.activeUser || !this.activeUser.id) return;
        const container = document.getElementById("history-list-container");
        if (!container) return;

        container.innerHTML = '<div style="text-align:center; padding:20px; color:#64748b;"><i class="fa-solid fa-spinner fa-spin"></i> Loading history...</div>';

        try {
            // Fetch using user ID, not phone
            const res = await fetch(`${SERVER_URL}/api/user/history/${this.activeUser.id}`);
            if (!res.ok) throw new Error("Failed to load history.");
            this.historyData = await res.json();
            this.renderHistoryList();
        } catch (e) {
            console.error(e);
            container.innerHTML = '<div style="text-align:center; padding:20px; color:#ef4444;">Failed to load history.</div>';
        }
    }

    renderHistoryList() {
        const container = document.getElementById("history-list-container");
        if (!container) return;

        if (!this.historyData || this.historyData.length === 0) {
            container.innerHTML = `
                <div class="empty-state-container">
                    <i class="fa-solid fa-folder-open"></i>
                    <h3>No Emergency History</h3>
                    <p>You haven't submitted any emergency reports yet.</p>
                </div>
            `;
            return;
        }

        // Get filter values
        const searchInput = document.getElementById("history-search");
        const typeSelect = document.getElementById("history-filter-type");
        const statusSelect = document.getElementById("history-filter-status");

        const q = searchInput ? searchInput.value.toLowerCase() : "";
        const t = typeSelect ? typeSelect.value.toLowerCase() : "all";
        const s = statusSelect ? statusSelect.value.toLowerCase() : "all";

        let filtered = this.historyData.filter(inc => {
            // Type Match
            let typeMatch = (t === "all");
            if (!typeMatch) {
                // Ensure correct matching between filter options and actual categories
                const incCategory = (inc.category || '').toLowerCase().replace('_', '');
                if (incCategory === t.replace('_', '')) {
                    typeMatch = true;
                }
            }

            // Status Match
            let incStatus = (inc.status || '').toLowerCase();
            let filterStatus = s;
            if (filterStatus === "dispatching responders") filterStatus = "dispatching";
            
            let statusMatch = (s === "all" || incStatus === filterStatus);

            // Search Match
            let searchMatch = false;
            if (!q) {
                searchMatch = true;
            } else {
                const searchStr = `${inc.id} ${inc.category || ''} ${inc.location || ''} ${inc.status || ''}`.toLowerCase();
                if (searchStr.includes(q)) searchMatch = true;
            }

            return typeMatch && statusMatch && searchMatch;
        });

        if (filtered.length === 0) {
            container.innerHTML = `
                <div class="empty-state-container">
                    <i class="fa-solid fa-filter"></i>
                    <h3>No matching emergencies found</h3>
                    <p>Try changing your search or filters.</p>
                </div>
            `;
            return;
        }

        let html = '';
        filtered.forEach(inc => {
            const dt = new Date(inc.createdAt || inc.networkReceivedAt);
            const optionsDate = { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit' };
            const optionsTime = { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true };
            const dateStr = new Intl.DateTimeFormat('en-US', optionsDate).format(dt);
            const timeStr = new Intl.DateTimeFormat('en-US', optionsTime).format(dt);

            const cat = (inc.category || 'Draft').toUpperCase();
            const catLower = (inc.category || '').toLowerCase();

            let agency = "Unknown Agency";
            let vehicle = "Unknown Vehicle";
            if (catLower === 'fire') { agency = "BFP"; vehicle = "Fire Truck"; }
            else if (catLower === 'medical') { agency = "Medical/EMS"; vehicle = "Ambulance"; }
            else if (catLower === 'police' || catLower === 'road_crash') { agency = "PNP"; vehicle = "Police Patrol"; }
            else if (catLower === 'flood' || catLower === 'rescue') { agency = "MDRRMO"; vehicle = "Rescue Vehicle"; }
            else if ((inc.status || '').toLowerCase() === 'draft') { agency = "Pending Selection"; vehicle = "None Assigned"; }

            // Check if there's an explicit assignedUnit
            if (inc.assignedUnit) vehicle = inc.assignedUnit;

            html += `
                <div class="history-card">
                    <div class="history-card-header">
                        <div class="history-card-title">
                            ${catLower === 'fire' ? '🔥' : (catLower === 'medical' ? '🚑' : (catLower ? '🚨' : '📝'))} ${cat} EMERGENCY
                        </div>
                        <span class="history-status-badge history-badge-${(inc.status || 'draft').toLowerCase().replace(" ", "")}">${inc.status}</span>
                    </div>
                    <div class="history-card-body">
                        <div><strong>Emergency ID:</strong> ALR-${dt.getFullYear()}-${String(inc.id).padStart(4, '0')}</div>
                        <div><strong>Location:</strong> ${inc.location || "N/A"}</div>
                        <div><strong>Reported:</strong> ${dateStr} - ${timeStr}</div>
                        <div><strong>Agency:</strong> ${agency}</div>
                        <div><strong>Vehicle:</strong> ${vehicle}</div>
                    </div>
                    <button class="history-view-details-btn" onclick="mobileClient.renderHistoryDetails('${inc.id}')">View Details &rarr;</button>
                </div>
            `;
        });

        container.innerHTML = html;
    }

    renderHistoryDetails(incidentId) {
        if (!this.historyData) return;
        const inc = this.historyData.find(i => String(i.id) === String(incidentId));
        if (!inc) return;

        const dt = new Date(inc.createdAt || inc.networkReceivedAt);
        const optionsDate = { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit' };
        const optionsTime = { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true };
        const dateStr = new Intl.DateTimeFormat('en-US', optionsDate).format(dt);
        const timeStr = new Intl.DateTimeFormat('en-US', optionsTime).format(dt);

        let agency = "Pending";
        let vehicle = "Pending";
        let responders = "Pending";

        if (['verified', 'dispatching', 'enroute', 'onscene', 'inprogress', 'resolved', 'closed'].includes(inc.status.toLowerCase())) {
            const catLower = (inc.category || '').toLowerCase();
            if (catLower === 'fire') { agency = "BFP"; vehicle = inc.assignedUnit || "Fire Truck"; responders = "Fire Responders"; }
            else if (catLower === 'medical') { agency = "Medical/EMS"; vehicle = inc.assignedUnit || "Ambulance"; responders = "Medical Responders"; }
            else if (catLower === 'police' || catLower === 'road_crash') { agency = "PNP"; vehicle = inc.assignedUnit || "Police Patrol"; responders = "Police Responders"; }
            else if (catLower === 'flood' || catLower === 'rescue') { agency = "MDRRMO"; vehicle = inc.assignedUnit || "Rescue Vehicle"; responders = "Rescue Team"; }
        }

        let eventsHtml = '';
        if (inc.events && inc.events.length > 0) {
            inc.events.forEach(ev => {
                eventsHtml += `
                    <div class="timeline-item">
                        <div class="timeline-dot"></div>
                        <div class="timeline-time">${ev.date_str} - ${ev.time_str}</div>
                        <div class="timeline-content">${ev.event_status}</div>
                    </div>
                `;
            });
        } else {
            // Default initial event
            eventsHtml = `
                <div class="timeline-item">
                    <div class="timeline-dot"></div>
                    <div class="timeline-time">${dateStr} - ${timeStr}</div>
                    <div class="timeline-content">Emergency Submitted</div>
                </div>
            `;
        }

        const modalDetails = document.getElementById("modal-history-details");
        const contentArea = document.getElementById("history-details-content");

        let draftActions = '';
        if (inc.status.toLowerCase() === 'draft' || inc.status.toLowerCase() === 'pending') {
            draftActions = `
                <div style="margin-top: 15px; display: flex; gap: 10px;">
                    <button onclick="mobileClient.continueDraftById('${inc.id}')" style="flex:1; padding: 10px; background: #3b82f6; color: white; border: none; border-radius: 6px; font-weight: 600;">Continue Report</button>
                    <button onclick="mobileClient.cancelDraft('${inc.id}')" style="flex:1; padding: 10px; background: #ef4444; color: white; border: none; border-radius: 6px; font-weight: 600;">Cancel Report</button>
                </div>
            `;
        }

        let resolutionData = '';
        if (inc.status.toLowerCase() === 'resolved') {
            resolutionData = `
                <div style="margin-top: 20px; background: #dcfce7; border: 1px solid #bbf7d0; padding: 15px; border-radius: 8px;">
                    <h3 style="margin: 0 0 10px 0; color: #166534; font-size: 14px;"><i class="fa-solid fa-circle-check"></i> Resolution Information</h3>
                    <div class="history-details">
                        <div><strong>Resolved By:</strong> ${agency} (${responders})</div>
                        <div><strong>Remarks:</strong> Emergency successfully resolved by the assigned response team.</div>
                    </div>
                </div>
            `;
        }

        contentArea.innerHTML = `
            <div style="background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 15px; margin-bottom: 20px;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                    <h3 style="margin: 0; font-size: 15px; color: #1e293b;">ALR-${dt.getFullYear()}-${String(inc.id).padStart(4, '0')}</h3>
                    <span class="history-status-badge history-badge-${inc.status.toLowerCase().replace(" ", "")}">${inc.status}</span>
                </div>
                <div class="history-details">
                    <div><strong>Type:</strong> <span style="text-transform: uppercase">${inc.category || 'Draft'}</span></div>
                    <div><strong>Location:</strong> ${inc.location || "N/A"}</div>
                    <div><strong>Date/Time:</strong> ${dateStr} - ${timeStr}</div>
                </div>
                ${draftActions}
            </div>
            
            ${inc.status.toLowerCase() !== 'draft' && inc.status.toLowerCase() !== 'cancelled' ? `
            <div style="background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 15px; margin-bottom: 20px;">
                <h3 style="margin: 0 0 10px 0; font-size: 14px; color: #1e293b;">Response Information</h3>
                <div class="history-details">
                    <div><strong>Assigned Agency:</strong> ${agency}</div>
                    <div><strong>Responders:</strong> ${responders}</div>
                    <div><strong>Rescue Vehicle:</strong> ${vehicle}</div>
                </div>
            </div>
            ` : ''}

            <h3 style="margin: 0 0 10px 0; font-size: 14px; color: #1e293b;">Emergency Timeline</h3>
            <div class="timeline-container">
                ${eventsHtml}
            </div>
            
            ${resolutionData}
        `;

        if (modalDetails) modalDetails.classList.remove("hidden");
    }

    continueDraftById(incidentId) {
        if (!this.historyData) return;
        const inc = this.historyData.find(i => String(i.id) === String(incidentId));
        if (inc) {
            document.getElementById("modal-history-details").classList.add("hidden");
            this.continueDraft(inc);
        }
    }

    continueDraft(incident) {
        this.activeIncident = incident;

        this.transitionAppState("chat");

        // Clear dynamic chat feed
        if (this.dynamicChatFeed) this.dynamicChatFeed.innerHTML = "";

        this.selectedCategory = this.activeIncident.category || null;
        const categoryButtons = document.querySelectorAll(".chat-category-btn");
        categoryButtons.forEach(b => {
            b.classList.remove("active");
            if (this.selectedCategory && b.getAttribute("data-cat") === this.selectedCategory) {
                b.classList.add("active");
            }
        });
        const catGrid = document.querySelector(".emergency-categories-grid");
        if (catGrid) {
            if (this.selectedCategory && this.activeIncident && (this.activeIncident.has_sent_messages || (this.activeIncident.status && this.activeIncident.status !== 'draft'))) {
                catGrid.classList.add("has-selection");
            } else {
                catGrid.classList.remove("has-selection");
            }
        }


        this.chatDetailsInput.disabled = false;
        this.chatSendBtn.disabled = false;
        this.btnAttachMedia.disabled = false;

        // Restore ticket UI
        this.chatIncidentId.textContent = this.activeIncident.id;
        const dt = new Date(this.activeIncident.createdAt || Date.now());
        const timeString = new Date(dt).toLocaleString('en-US', {
            month: 'short', day: 'numeric', year: 'numeric',
            hour: 'numeric', minute: 'numeric', hour12: true
        });
        this.chatIncidentTime.textContent = timeString;
        this.reportStatusBadge.textContent = "Draft";
        this.reportStatusBadge.style.backgroundColor = "rgba(142, 142, 147, 0.15)";
        this.reportStatusBadge.style.color = "var(--text-secondary)";

        localStorage.setItem("alerto-active-incident", JSON.stringify(this.activeIncident));

        this.restoreChatHistory();
    }

    async restoreChatHistory() {
        if (!this.activeIncident) return;
        
        // Reset seen server message IDs
        this.seenMessageIds = new Set();

        // Recover selectedCategory from active incident if not set
        if (!this.selectedCategory && this.activeIncident.category && this.activeIncident.category !== 'draft') {
            this.selectedCategory = this.activeIncident.category;
        }

        // Clear chat first to avoid duplication
        this.dynamicChatFeed.innerHTML = "";
        
        // Inject the auto-reply activation message
        if (this.activeIncident.status && this.activeIncident.status !== 'draft') {
            const sosMessage = `🚨 INCIDENT ACTIVATED<br>
Ticket Code: <b>${this.activeIncident.id}</b><br>
Your emergency request has been received.<br>
Keep this ticket number for reference.<br><br>
Your emergency location and details have been sent to the Command Center.<br>
For emergency validation, please provide:<br>
📸 Validation picture of the incident<br>
🎥 Validation video, if available<br>
Stay calm and provide clear updates.`;
            this.appendChatMessage("Command Center (Auto)", sosMessage, "incoming-bubble", this.activeIncident.createdAt);
        }
        
        let hasNewMessages = false;
        let serverHasCatMsg = false;
        
        // 1. Fetch new messages from the database
        if (this.activeIncident.id && !String(this.activeIncident.id).startsWith("DRAFT-")) {
            try {
                const response = await fetch(`${SERVER_URL}/api/incidents/${this.activeIncident.id}/messages`);
                if (response.ok) {
                    const data = await response.json();
                    if (data.success && data.messages && data.messages.length > 0) {
                        hasNewMessages = true;
                        
                        // Check if server messages already have Selected Emergency
                        for (let msg of data.messages) {
                            const c = (msg.message_content || '').toUpperCase();
                            if (c.startsWith('SELECTED EMERGENCY:') || c.startsWith('SELECTED CATEGORY:')) {
                                serverHasCatMsg = true;
                                if (!this.selectedCategory) {
                                    const parts = msg.message_content.split(':');
                                    if (parts.length > 1) {
                                        this.selectedCategory = parts[1].trim().toLowerCase();
                                    }
                                }
                                break;
                            }
                        }

                        data.messages.forEach(msg => {
                            if (msg.id) this.seenMessageIds.add(String(msg.id));
                            if (msg.client_message_id) this.seenMessageIds.add(String(msg.client_message_id));

                            const isMe = this.activeUser && (String(msg.sender_id) === String(this.activeUser.id) || String(msg.sender_id) === String(this.activeIncident?.reporterId));
                            let senderName = 'Citizen';
                            let bubbleClass = 'incoming-bubble';

                            if (isMe) {
                                senderName = 'You';
                                bubbleClass = 'outgoing-bubble';
                            } else if (msg.sender_role === 'Command Center' || msg.sender_role === 'ADMIN' || msg.sender_id === 'ADMIN') {
                                senderName = 'Command Center';
                                bubbleClass = 'incoming-bubble';
                            } else if (msg.sender_role && String(msg.sender_role).startsWith('Barangay')) {
                                senderName = msg.sender_role;
                                bubbleClass = 'incoming-bubble';
                            } else if (msg.sender_role === 'Citizen App') {
                                senderName = 'Citizen';
                                bubbleClass = 'incoming-bubble';
                            } else {
                                senderName = msg.sender_role || 'Command Center';
                                bubbleClass = 'incoming-bubble';
                            }
                            
                            if (msg.message_type === 'text' && msg.message_content) {
                                this.appendChatMessage(senderName, msg.message_content, bubbleClass, msg.timestamp, msg.sender_profile_image, msg.sender_gender);
                            } else if ((msg.message_type === 'image' || msg.message_type === 'video') && msg.media_url) {
                                const mediaSrc = msg.media_url.startsWith('http') ? msg.media_url : `${SERVER_URL}${msg.media_url}`;
                                const attObj = {
                                    type: msg.message_type,
                                    data: mediaSrc
                                };
                                this.appendMediaMessageBubble(attObj, senderName, bubbleClass, msg.timestamp, msg.sender_profile_image, msg.sender_gender);
                            }
                        });
                    }
                }
            } catch (e) {
                console.error("Failed to restore message history", e);
            }
        }

        // If server messages did not contain the Selected Emergency bubble, but this report has a category, append it now
        if (!serverHasCatMsg && this.selectedCategory && (this.activeIncident.has_sent_messages || this.activeIncident.status !== 'draft')) {
            this.appendChatMessage("You", `Selected Emergency: ${this.selectedCategory.toUpperCase()}`, "outgoing-bubble", this.activeIncident.createdAt, this.activeUser?.profile_image, this.activeUser?.gender);
        }

        // 2. Reconstruct legacy chat history from details ONLY if no new messages exist
        if (!hasNewMessages && this.activeIncident.details) {
            const parts = this.activeIncident.details.split(" | ");
            parts.forEach(part => {
                const trimmed = part.trim();
                if (trimmed.startsWith("Notes: ")) {
                    this.appendChatMessage("You", trimmed.replace("Notes: ", "").trim(), "outgoing-bubble", this.activeIncident.createdAt, this.activeUser?.profile_image, this.activeUser?.gender);
                } else if (trimmed.startsWith("Dispatcher: ")) {
                    this.appendChatMessage("Command Center", trimmed.replace("Dispatcher: ", "").trim(), "incoming-bubble", this.activeIncident.createdAt);
                } else if (trimmed) {
                    // Fallback
                    this.appendChatMessage("System", trimmed, "incoming-bubble", this.activeIncident.createdAt);
                }
            });
        }

        // 3. Ensure status updates from events are also logged if available
        if (this.activeIncident.events && Array.isArray(this.activeIncident.events)) {
            // Sort by timestamp
            const sortedEvents = this.activeIncident.events.sort((a, b) => a.timestamp - b.timestamp);
            sortedEvents.forEach(event => {
                if (event.event_status === 'SOS alert activated') {
                    // We only want to print non-chat events if they are meaningful status changes
                } else if (event.event_status !== 'chat_message' && event.event_status !== 'Emergency Details Updated') {
                    this.appendChatMessage("System", `Status Updated: ${event.event_status}`, "incoming-bubble", event.timestamp);
                }
            });
        }
    }

    async cancelDraft(incidentId) {
        if (this.isCancelingDraft) return;
        this.isCancelingDraft = true;
        if (!confirm("Are you sure you want to cancel this emergency report? This action cannot be undone.")) {
            this.isCancelingDraft = false;
            return;
        }

        try {
            let res;
            if (incidentId && incidentId.startsWith('DRAFT-')) {
                const userId = this.activeUser?.id || incidentId.replace('DRAFT-', '');
                res = await fetch(`${SERVER_URL}/api/incidents/draft/${userId}`, {
                    method: 'DELETE'
                });
            } else {
                let endpoint = `${SERVER_URL}/api/incidents/${incidentId}/cancel`;
                let bodyParams = {
                    userId: this.activeUser.id,
                    phone: this.activeUser.phone
                };
                
                res = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(bodyParams)
                });
                
                if (res.status === 401) {
                    let jsonRes = await res.json();
                    if (jsonRes.passcodeRequired) {
                        let pass = prompt("This incident has active interactions. Passcode required to cancel:");
                        if (!pass) {
                            this.isCancelingDraft = false;
                            return;
                        }
                        bodyParams.passcode = pass;
                        res = await fetch(endpoint, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(bodyParams)
                        });
                    }
                }
            }

            if (res.ok) {
                alert("Emergency report cancelled successfully.");
                const histDetails = document.getElementById("modal-history-details");
                if (histDetails) histDetails.classList.add("hidden");

                // Clear active incident if it matches
                if (this.activeIncident && this.activeIncident.id === incidentId) {
                    this.activeIncident = null;
                    localStorage.removeItem("alerto-active-incident");
                }

                if (this.modalDraftConflict) this.modalDraftConflict.classList.add("hidden");
                this.fetchHistory();
            } else {
                alert("Failed to cancel emergency report. Please try again.");
            }
        } catch (err) {
            alert("Network error: Could not cancel emergency report.");
            console.error(err);
        } finally {
            this.isCancelingDraft = false;
        }
    }

    setupMapSettings() {
        const btnMapSettings = document.getElementById("btn-map-settings");
        const panel = document.getElementById("map-settings-panel");
        const btnClose = document.getElementById("close-map-settings");
        const options = document.querySelectorAll(".map-type-option");

        if (!btnMapSettings || !panel) return;

        // Toggle panel
        btnMapSettings.addEventListener("click", () => {
            panel.classList.toggle("show");
        });

        // Close panel
        if (btnClose) {
            btnClose.addEventListener("click", () => {
                panel.classList.remove("show");
            });
        }

        // Close panel when clicking outside
        document.addEventListener("click", (e) => {
            if (!panel.contains(e.target) && !btnMapSettings.contains(e.target) && panel.classList.contains("show")) {
                panel.classList.remove("show");
            }
        });

        const tileLayers = {
            'default': 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
            'satellite': 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
            'terrain': 'https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}'
        };

        // Handle layer change
        options.forEach(opt => {
            opt.addEventListener("click", () => {
                if (!this.homeMap) return;

                // Update UI
                options.forEach(o => o.classList.remove("active"));
                opt.classList.add("active");

                // Update Map Layer
                const type = opt.dataset.type;
                if (tileLayers[type]) {
                    if (this.homeTileLayer) {
                        this.homeMap.removeLayer(this.homeTileLayer);
                    }
                    this.homeTileLayer = L.tileLayer(tileLayers[type]);
                    this.homeTileLayer.addTo(this.homeMap);
                    
                    localStorage.setItem("alerto_user_map_type", type);
                }

                // Close panel after selection on mobile
                if (window.innerWidth <= 768) {
                    panel.classList.remove("show");
                }
            });
        });
    }

    syncProfileUI() {
        if (!this.activeUser) return;

        const nameEl = document.getElementById("profile-display-name");
        if (nameEl) nameEl.textContent = this.activeUser.name || "";

        const emailEl = document.getElementById("profile-display-email");
        if (emailEl) emailEl.textContent = this.activeUser.email || this.activeUser.phone || "";

        const imgEl = document.getElementById("profile-avatar-img");
        const placeholderEl = document.getElementById("profile-avatar-placeholder");

        if (this.activeUser.profile_image && imgEl && placeholderEl) {
            let imgUrl = this.activeUser.profile_image;
            if (imgUrl.startsWith('/')) {
                imgUrl = SERVER_URL + imgUrl;
            }
            // Add cache-busting timestamp just in case
            if (!imgUrl.includes('?')) {
                imgUrl += "?t=" + new Date().getTime();
            }

            imgEl.onload = () => {
                imgEl.classList.remove("hidden");
                placeholderEl.classList.add("hidden");
            };
            imgEl.onerror = () => {
                imgEl.classList.add("hidden");
                placeholderEl.classList.remove("hidden");
            };
            imgEl.src = imgUrl;
        } else if (imgEl && placeholderEl) {
            imgEl.classList.add("hidden");
            placeholderEl.classList.remove("hidden");
        }
    }
}

let mobileClient;
document.addEventListener("DOMContentLoaded", () => {
    mobileClient = new CitizenMobileClient();
    window.mobileClient = mobileClient;
});

// Global Lightbox Logic (User Side)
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

    if (e.target.tagName === "IMG" && (e.target.closest(".chat-message-bubble") || e.target.classList.contains("flood-popup-photo"))) {
        const img = document.createElement("img");
        img.src = e.target.src;
        lightboxContainer.innerHTML = "";
        lightboxContainer.appendChild(img);
        lightbox.classList.remove("hidden");
    } else if (e.target.tagName === "VIDEO" && e.target.closest(".chat-message-bubble")) {
        const video = document.createElement("video");
        video.src = e.target.src;
        video.controls = true;
        video.autoplay = true;
        lightboxContainer.innerHTML = "";
        lightboxContainer.appendChild(video);
        lightbox.classList.remove("hidden");
    }
});



