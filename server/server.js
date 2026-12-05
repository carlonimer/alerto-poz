require('dotenv').config();
const { initDatabase: initializeTables } = require('./database/init');
const { generateToken, verifyAdmin } = require('./middleware/auth.js');
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const twilio = require('twilio');
const crypto = require('crypto');
const multer = require('multer');
const exifr = require('exifr');
const barangayService = require('./services/barangay_service');

async function getMediaMetadataMarkdown(filePath) {
    let fallback = `\n\n**Proof of Evidence**\n* 📍 Location: Unavailable\n* Latitude: Unavailable\n* Longitude: Unavailable\n* Date: Unavailable\n* Time: Unavailable\n* Day: Unavailable`;
    try {
        const metadata = await exifr.parse(filePath, { tiff: true, exif: true, gps: true }).catch(() => null);
        
        if (!metadata) {
            return fallback;
        }

        let lat = metadata.latitude;
        let lng = metadata.longitude;
        let captureDate = metadata.DateTimeOriginal || metadata.CreateDate || metadata.ModifyDate;

        let location = "Unavailable";
        let latStr = lat ? lat.toFixed(6) : "Unavailable";
        let lngStr = lng ? lng.toFixed(6) : "Unavailable";
        let dateStr = "Unavailable";
        let timeStr = "Unavailable";
        let dayStr = "Unavailable";

        if (lat && lng) {
            try {
                const geo = await barangayService.resolveLocation(lat, lng);
                if (geo && geo.formattedAddress) {
                    location = geo.formattedAddress;
                }
            } catch (e) {
                console.error("EXIF reverse geocoding failed", e);
            }
        }

        if (captureDate) {
            const d = new Date(captureDate);
            if (!isNaN(d.getTime())) {
                const optionsDate = { month: 'long', day: 'numeric', year: 'numeric' };
                const optionsTime = { hour: 'numeric', minute: '2-digit', hour12: true };
                const optionsDay = { weekday: 'long' };
                
                dateStr = d.toLocaleDateString('en-US', optionsDate);
                timeStr = d.toLocaleTimeString('en-US', optionsTime);
                dayStr = d.toLocaleDateString('en-US', optionsDay);
            }
        }

        return `\n\n**Proof of Evidence**\n* 📍 Location: ${location}\n* Latitude: ${latStr}\n* Longitude: ${lngStr}\n* Date: ${dateStr}\n* Time: ${timeStr}\n* Day: ${dayStr}`;
        
    } catch (err) {
        console.error("EXIF Parsing error:", err);
        return fallback;
    }
}

// Configure Multer for secure profile picture uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadPath = path.join(__dirname, 'public', 'uploads', 'profiles');
        if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath, { recursive: true });
        cb(null, uploadPath);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'avatar-' + uniqueSuffix + ext);
    }
});

const uploadProfile = multer({
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB max
    fileFilter: (req, file, cb) => {
        const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/octet-stream'];
        if (allowedTypes.includes(file.mimetype) || (file.originalname && file.originalname.match(/\.(jpg|jpeg|png|webp)$/i))) {
            cb(null, true);
        } else {
            cb(new Error("Invalid file type. Only JPG, PNG, and WebP are allowed."));
        }
    }
});

// Configure Multer for chat media uploads
const chatMediaStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadPath = path.join(__dirname, 'public', 'uploads', 'chat');
        if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath, { recursive: true });
        cb(null, uploadPath);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'chat-' + uniqueSuffix + ext);
    }
});

const uploadChatMedia = multer({
    storage: chatMediaStorage,
    limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB max for videos
    fileFilter: (req, file, cb) => {
        const allowedTypes = [
            'image/jpeg', 'image/jpg', 'image/png', 'image/webp',
            'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/3gp', 'video/x-matroska', 'video/avi', 'video/mpeg',
            'application/octet-stream'
        ];
        const isVideoOrImageExt = file.originalname && file.originalname.match(/\.(jpg|jpeg|png|webp|mp4|webm|mov|3gp|mkv|avi)$/i);
        if (file.mimetype.startsWith('video/') || file.mimetype.startsWith('image/') || allowedTypes.includes(file.mimetype) || isVideoOrImageExt) {
            cb(null, true);
        } else {
            cb(new Error("Invalid file type. Allowed formats: JPG, PNG, WebP, MP4, WebM, MOV, 3GP, MKV."));
        }
    }
});

const feedbackMediaStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadPath = path.join(__dirname, 'public', 'uploads', 'feedbacks');
        if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath, { recursive: true });
        cb(null, uploadPath);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'feedback-' + uniqueSuffix + ext);
    }
});

const uploadFeedbackMedia = multer({
    storage: feedbackMediaStorage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB max
    fileFilter: (req, file, cb) => {
        const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
        if (allowedTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error("Invalid file type. Only JPG, JPEG, PNG, and WebP are allowed."));
        }
    }
});


const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Serve static client assets directly from server
app.use('/public', express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));
app.use('/web', express.static(path.join(__dirname, '../client/web')));
app.use('/dashboard', express.static(path.join(__dirname, '../client/dashboard')));
app.use('/responder', express.static(path.join(__dirname, '../client/responder')));

// Redirect root path dynamically: Mobile devices to /web, Desktops/Laptops to /dashboard
app.get('/', (req, res) => {
    const ua = req.headers['user-agent'] || '';
    const isMobile = /Mobi|Android|iPhone|iPad|Windows Phone|Mobile/i.test(ua);
    if (isMobile) {
        res.redirect('/web');
    } else {
        res.redirect('/dashboard');
    }
});

const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});
app.set('io', io);

// MySQL Database Credentials Configuration
const dbConfig = {
    host: process.env.DB_HOST || '127.0.0.1',
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'alerto_poz',
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined
};

// JSON Local Fallback File Database Configuration
const JSON_DB_FILE = path.join(__dirname, 'db.json');
const INITIAL_JSON_DB = {
    users: [
        { id: 1, phone: "09998887777", email: "mdrrmo@pozorrubio.gov.ph", password: "$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa", name: "MDRRMO Command Center", type: "mdrrmo_admin", active: 1, otp_code: null, otp_expires: null, otp_type: null },
        { id: 2, phone: null, email: "carlonimer36@gmail.com", password: "$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa", name: "Ryzenn Tran", type: "citizen", active: 1, id_verification_status: "Approved", id_verified: 1, otp_code: null, otp_expires: null, otp_type: null },
        { id: 101, phone: "09998887770", email: "admin@pozorrubio.gov.ph", password: "$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa", name: "MDRRMO Admin", type: "mdrrmo_admin", active: 1, barangay: null },
        { id: 102, phone: "09998887771", email: "bfp@pozorrubio.gov.ph", password: "$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa", name: "BFP Admin", type: "bfp_admin", active: 1, barangay: null },
        { id: 103, phone: "09998887772", email: "pnp@pozorrubio.gov.ph", password: "$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa", name: "PNP Admin", type: "pnp_admin", active: 1, barangay: null },
        { id: 104, phone: "09998887773", email: "buneg@pozorrubio.gov.ph", password: "$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa", name: "Brgy Buneg Admin", type: "barangay_admin", active: 1, barangay: "Buneg" }
    ],
    incidents: [],
    responders: [
        { id: "poz-ems-1", name: "Pozorrubio Ambulance 1", type: "medical", lat: 16.106524, lng: 120.540172, base_lat: 16.106524, base_lng: 120.540172, status: "available", icon: "fa-truck-medical" },
        { id: "poz-ems-2", name: "Pangasinan Red Cross (Manaoag Sub)", type: "medical", lat: 16.0448, lng: 120.4862, base_lat: 16.0448, base_lng: 120.4862, status: "available", icon: "fa-plus-square" },
        { id: "poz-fire-1", name: "Pozorrubio BFP Fire Truck 1", type: "fire", lat: 16.113999, lng: 120.546323, base_lat: 16.113999, base_lng: 120.546323, status: "available", icon: "fa-fire-extinguisher" },
        { id: "poz-police-1", name: "Pozorrubio PNP Mobile Patrol 1", type: "police", lat: 16.109908, lng: 120.545195, base_lat: 16.109908, base_lng: 120.545195, status: "available", icon: "fa-shield-halved" },
        { id: "poz-police-2", name: "Pozorrubio PNP Mobile Patrol 2", type: "police", lat: 16.109908, lng: 120.545195, base_lat: 16.109908, base_lng: 120.545195, status: "available", icon: "fa-shield-halved" }
    ],
    broadcasts: [],
    rescue_vehicles: [],
    water_devices: []
};

let pool = null;
let useMySQL = false;

// 1. Initialise MySQL Connection and Geofenced tables
async function initDatabase() {
    try {
        // Connect without db parameter first to ensure db exists
        const initConn = await mysql.createConnection({
            host: dbConfig.host,
            port: dbConfig.port,
            user: dbConfig.user,
            password: dbConfig.password,
            ssl: dbConfig.ssl
        });
        await initConn.query(`CREATE DATABASE IF NOT EXISTS \`${dbConfig.database}\`;`);
        await initConn.end();

        // Instantiate pool
        pool = mysql.createPool(dbConfig);
        
        // Self-healing database structure check
        try {
            const [columns] = await pool.query("SHOW COLUMNS FROM users");
            const hasEmail = columns.some(col => col.Field === 'email');
            if (!hasEmail) {
                console.log("Database schema upgrade: Dropping and recreating users table.");
                await pool.query("DROP TABLE IF EXISTS users;");
            }
        } catch (e) {
            // Table doesn't exist yet, which is fine
        }

        try {
            await pool.query("ALTER TABLE incidents MODIFY COLUMN category VARCHAR(50) NULL");
        } catch (e) {
            // Table doesn't exist yet, which is fine
        }

        await initializeTables(pool);

        useMySQL = true;
        console.log(`ALERTO-POZ Database Status: MySQL Database "${dbConfig.database}" Initialized Successfully.`);
        await ensureWeatherStatusTable();
    } catch (err) {
        useMySQL = false;
        console.warn("ALERTO-POZ Database Status Warning: MySQL Server connection failed.");
        console.warn(`Reason: ${err.message}`);
        console.log("SYSTEM ACTION: falling back to local JSON database simulation (db.json) for offline testing.");
        
        // Setup initial local JSON database if not exists
        if (!fs.existsSync(JSON_DB_FILE)) {
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(INITIAL_JSON_DB, null, 4));
        }
        await ensureWeatherStatusTable();
    }
}

// 2. Database Action Wrappers (Toggles MySQL vs JSON DB seamlessly)
async function logActivity(userId, action, req) {
    const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;
    const device = req.headers['user-agent'] || 'Unknown Device';
    const now = new Date();
    const date = now.toISOString().split('T')[0];
    const time = now.toTimeString().split(' ')[0];
    
    if (useMySQL) {
        // Assume activity_logs table exists if mysql is used
        try {
            await pool.query(
                "INSERT INTO activity_logs (userId, action, ipAddress, device, date, time) VALUES (?, ?, ?, ?, ?, ?)",
                [userId, action, ipAddress, device, date, time]
            );
        } catch(e) { console.error("Log error", e); }
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        if (!db.activityLogs) db.activityLogs = [];
        db.activityLogs.push({
            id: Date.now(),
            userId,
            action,
            ipAddress,
            device,
            date,
            time
        });
    }
}

async function recordIncidentEvent(incidentId, ticketNumber, eventStatus, previousStatus, newStatus, actorSource) {
    if (!useMySQL) return; // We only support this for MySQL as per instructions
    try {
        const now = new Date();
        const optionsDate = { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit' };
        const optionsTime = { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true };
        
        const dateStr = new Intl.DateTimeFormat('en-US', optionsDate).format(now);
        const timeStr = new Intl.DateTimeFormat('en-US', optionsTime).format(now);
        const timestamp = now.getTime();

        await pool.query(
            "INSERT INTO incident_events (incident_id, ticket_number, event_status, previous_status, new_status, actor_source, date_str, time_str, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [incidentId, ticketNumber || null, eventStatus, previousStatus || null, newStatus || null, actorSource, dateStr, timeStr, timestamp]
        );
        
        // Broadcast the event so active admins/clients can update their history view
        io.emit('incident-event-recorded', {
            incident_id: incidentId,
            ticket_number: ticketNumber,
            event_status: eventStatus,
            previous_status: previousStatus,
            new_status: newStatus,
            actor_source: actorSource,
            date_str: dateStr,
            time_str: timeStr,
            timestamp
        });
    } catch(e) {
        console.error("Failed to record incident event:", e);
    }
}

async function getDBState() {
    if (useMySQL) {
        // Patch legacy responders that have NULL base_lat
        await pool.query("UPDATE responders SET base_lat = 16.1086, base_lng = 120.5424 WHERE id = 'poz-amb-1' AND base_lat IS NULL");
        await pool.query("UPDATE responders SET base_lat = 16.0435, base_lng = 120.4850 WHERE id = 'prc-amb-1' AND base_lat IS NULL");
        await pool.query("UPDATE responders SET base_lat = 16.1145, base_lng = 120.5466 WHERE id = 'poz-fire-1' AND base_lat IS NULL");
        await pool.query("UPDATE responders SET base_lat = 16.1115, base_lng = 120.5484 WHERE id = 'poz-police-1' AND base_lat IS NULL");
        await pool.query("UPDATE responders SET base_lat = 16.0820, base_lng = 120.5180 WHERE id = 'poz-police-2' AND base_lat IS NULL");
        await pool.query("UPDATE responders SET base_lat = lat, base_lng = lng WHERE base_lat IS NULL");
        
        // Force reset any available responders that are stuck at an old incident location
        await pool.query("UPDATE responders SET lat = base_lat, lng = base_lng WHERE status = 'available' AND base_lat IS NOT NULL AND (lat != base_lat OR lng != base_lng)");
        
        // Ensure all application tables exist (for automatic migrations)
        await pool.query(`CREATE TABLE IF NOT EXISTS activity_logs (id INT AUTO_INCREMENT PRIMARY KEY, user_id INT, action VARCHAR(255), ip_address VARCHAR(100), user_agent TEXT, created_at BIGINT)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS feedbacks (id INT AUTO_INCREMENT PRIMARY KEY, user_id INT, subject VARCHAR(255), category VARCHAR(100), message TEXT, media_path VARCHAR(255), status VARCHAR(50) DEFAULT 'New', created_at BIGINT, updated_at BIGINT)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS incident_events (id INT AUTO_INCREMENT PRIMARY KEY, incident_id VARCHAR(50), type VARCHAR(100), details TEXT, timestamp BIGINT)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS map_settings (user_id INT PRIMARY KEY, map_type VARCHAR(50), live_location TINYINT(1), gps_enabled TINYINT(1), show_traffic TINYINT(1), show_disaster_zones TINYINT(1), show_evacuation_centers TINYINT(1), show_barangay_boundaries TINYINT(1), navigation_preference VARCHAR(50), notification_radius INT, emergency_alert_radius INT, auto_refresh TINYINT(1), dark_mode TINYINT(1), created_at BIGINT, updated_at BIGINT)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS messages (id INT AUTO_INCREMENT PRIMARY KEY, incident_id VARCHAR(50) NOT NULL, sender_id VARCHAR(50) NOT NULL, sender_role VARCHAR(50) NOT NULL DEFAULT 'Citizen App', message_type VARCHAR(20) NOT NULL DEFAULT 'text', message_content TEXT NULL, media_url LONGTEXT NULL, client_message_id VARCHAR(100) NULL, timestamp BIGINT NOT NULL, INDEX(incident_id), INDEX(client_message_id))`);
        await pool.query(`CREATE TABLE IF NOT EXISTS hardware_devices (device_id VARCHAR(80) PRIMARY KEY, secret_token VARCHAR(120) NOT NULL, barangay VARCHAR(100) NOT NULL, last_connection BIGINT NULL, last_press BIGINT NULL, status VARCHAR(30) DEFAULT 'online')`);
        await pool.query(`CREATE TABLE IF NOT EXISTS hardware_button_events (id VARCHAR(80) PRIMARY KEY, device_id VARCHAR(80) NOT NULL, barangay VARCHAR(100) NOT NULL, event_nonce VARCHAR(140) NULL, press_sequence INT NULL, status VARCHAR(30) DEFAULT 'pending', acknowledged_by VARCHAR(100) NULL, report_id VARCHAR(80) NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS flood_zones (id VARCHAR(60) PRIMARY KEY, barangay VARCHAR(100) NOT NULL, device_id VARCHAR(80) NULL, trigger_event_id VARCHAR(80) NULL, incident_id VARCHAR(60) NULL, shape_type VARCHAR(30) NOT NULL, coordinates LONGTEXT NOT NULL, geojson LONGTEXT NULL, radius DOUBLE NULL, center_lat DOUBLE NULL, center_lng DOUBLE NULL, severity VARCHAR(30) DEFAULT 'high', location_label VARCHAR(255) NULL, description TEXT NULL, photo_url LONGTEXT NULL, created_by VARCHAR(100) NULL, verified_by VARCHAR(100) NULL, assigned_responder VARCHAR(100) NULL, status VARCHAR(40) DEFAULT 'Pending Verification', created_at BIGINT NOT NULL, updated_at BIGINT NULL)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS barangay_assistance_requests (id VARCHAR(60) PRIMARY KEY, barangay VARCHAR(100) NOT NULL, device_id VARCHAR(80) NULL, trigger_event_id VARCHAR(80) NULL, requested_by VARCHAR(100) NULL, incident_id VARCHAR(60) NULL, assistance_type VARCHAR(100) DEFAULT 'Additional Responders / Backup', location_label VARCHAR(255) NULL, lat DOUBLE NULL, lng DOUBLE NULL, affected_people VARCHAR(60) NULL, description TEXT NULL, photo_url LONGTEXT NULL, assigned_responder VARCHAR(100) NULL, verified_by VARCHAR(100) NULL, status VARCHAR(40) DEFAULT 'Pending', created_at BIGINT NOT NULL, updated_at BIGINT NULL)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS barangay_notifications (id VARCHAR(80) PRIMARY KEY, barangay VARCHAR(100) NOT NULL, title VARCHAR(255) NOT NULL, message TEXT NOT NULL, severity VARCHAR(30) DEFAULT 'warning', sent_by VARCHAR(100) NULL, flood_zone_id VARCHAR(80) NULL, created_at BIGINT NOT NULL)`);
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN device_id VARCHAR(80) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN trigger_event_id VARCHAR(80) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN incident_id VARCHAR(60) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN geojson LONGTEXT NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN center_lat DOUBLE NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN center_lng DOUBLE NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN photo_url LONGTEXT NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN verified_by VARCHAR(100) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN assigned_responder VARCHAR(100) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones ADD COLUMN updated_at BIGINT NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE flood_zones MODIFY COLUMN status VARCHAR(40) DEFAULT 'Pending Verification'"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN device_id VARCHAR(80) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN trigger_event_id VARCHAR(80) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN assistance_type VARCHAR(100) DEFAULT 'Additional Responders / Backup'"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN location_label VARCHAR(255) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN affected_people VARCHAR(60) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN photo_url LONGTEXT NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN assigned_responder VARCHAR(100) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN verified_by VARCHAR(100) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE barangay_assistance_requests ADD COLUMN updated_at BIGINT NULL"); } catch(e) {}
        try {
            await pool.query("INSERT IGNORE INTO hardware_devices (device_id, secret_token, barangay, status) VALUES ('ALERTO-BRGY-BUNEG-01', 'brgy_buneg_secret_key_123', 'Buneg', 'online'), ('ALERTO-DEMO-01', 'demo_secret_key_123', 'Buneg', 'online'), ('ALERTO-BRGY-POBLACION-01', 'brgy_poblacion_secret_key_123', 'Poblacion I', 'online')");
        } catch(e) {}
        try { await pool.query("ALTER TABLE messages MODIFY COLUMN media_url LONGTEXT NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE messages ADD COLUMN client_message_id VARCHAR(100) NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE messages ADD COLUMN sender_role VARCHAR(50) NOT NULL DEFAULT 'Citizen App'"); } catch(e) {}
        try { await pool.query("ALTER TABLE messages ADD COLUMN message_type VARCHAR(20) NOT NULL DEFAULT 'text'"); } catch(e) {}
        try { await pool.query("ALTER TABLE messages ADD COLUMN message_content TEXT NULL"); } catch(e) {}
        try { await pool.query("ALTER TABLE messages MODIFY COLUMN sender_id VARCHAR(50) NOT NULL DEFAULT '0'"); } catch(e) {}

        // Ensure user profile columns exist
        const [userCols] = await pool.query("SHOW COLUMNS FROM users");
        const userColNames = userCols.map(c => c.Field);
        if (!userColNames.includes('profile_image')) await pool.query("ALTER TABLE users ADD COLUMN profile_image VARCHAR(255) NULL");
        if (!userColNames.includes('first_name')) await pool.query("ALTER TABLE users ADD COLUMN first_name VARCHAR(100) NULL");
        if (!userColNames.includes('middle_name')) await pool.query("ALTER TABLE users ADD COLUMN middle_name VARCHAR(100) NULL");
        if (!userColNames.includes('last_name')) await pool.query("ALTER TABLE users ADD COLUMN last_name VARCHAR(100) NULL");
        if (!userColNames.includes('suffix')) await pool.query("ALTER TABLE users ADD COLUMN suffix VARCHAR(20) NULL");
        if (!userColNames.includes('birthdate')) await pool.query("ALTER TABLE users ADD COLUMN birthdate VARCHAR(50) NULL");
        if (!userColNames.includes('gender')) await pool.query("ALTER TABLE users ADD COLUMN gender VARCHAR(20) NULL");
        if (!userColNames.includes('address')) await pool.query("ALTER TABLE users ADD COLUMN address TEXT NULL");
        if (!userColNames.includes('updated_at')) await pool.query("ALTER TABLE users ADD COLUMN updated_at BIGINT NULL");
        
        const [users] = await pool.query("SELECT * FROM users");
        const [incidents] = await pool.query(`
            SELECT i.*, u.profile_image, u.gender 
            FROM incidents i 
            LEFT JOIN users u ON (BINARY i.reporterId = BINARY CAST(u.id AS CHAR) OR BINARY i.reporterPhone = BINARY u.phone) 
            ORDER BY i.createdAt DESC
        `);
        const parsedIncidents = incidents.map(inc => {
            if (inc.media && typeof inc.media === 'string') {
                try { inc.media = JSON.parse(inc.media); } catch(e) { inc.media = []; }
            }
            return inc;
        });
        const [responders] = await pool.query("SELECT * FROM responders");
        const [broadcasts] = await pool.query("SELECT * FROM broadcasts ORDER BY timestamp DESC");
        let rescue_vehicles = [];
        try {
            const [rvRows] = await pool.query("SELECT * FROM rescue_vehicles WHERE is_active = 1 OR is_active IS NULL ORDER BY id DESC");
            rescue_vehicles = rvRows.map(v => ({
                ...v,
                plate_number: v.plate_number || v.number || '',
                number: v.plate_number || v.number || '',
                barangay: v.barangay || v.agency || 'Pozorrubio'
            }));
        } catch (e) {}
        let rescue_vehicle_assignments = [];
        try {
            const [rvaRows] = await pool.query("SELECT * FROM rescue_vehicle_assignments ORDER BY assigned_at DESC, id DESC LIMIT 150");
            rescue_vehicle_assignments = rvaRows;
        } catch (e) {}
        const [water_devices] = await pool.query("SELECT * FROM water_devices");
        let flood_zones = [];
        try {
            const [fzRows] = await pool.query("SELECT * FROM flood_zones WHERE LOWER(status) NOT IN ('resolved', 'rejected', 'deleted') ORDER BY created_at DESC");
            flood_zones = fzRows.map(fz => {
                let coords = fz.coordinates;
                if (typeof coords === 'string') {
                    try { coords = JSON.parse(coords); } catch (e) { coords = []; }
                }
                let geojson = fz.geojson;
                if (typeof geojson === 'string') {
                    try { geojson = JSON.parse(geojson); } catch (e) { geojson = null; }
                }
                return { ...fz, coordinates: coords, geojson };
            });
        } catch (e) {}
        let barangay_assistance_requests = [];
        try {
            const [arRows] = await pool.query("SELECT * FROM barangay_assistance_requests ORDER BY created_at DESC LIMIT 100");
            barangay_assistance_requests = arRows;
        } catch (e) {}
        let hardware_devices = [];
        try {
            const [hdRows] = await pool.query("SELECT * FROM hardware_devices");
            hardware_devices = hdRows;
        } catch (e) {}
        let hardware_button_events = [];
        try {
            const [heRows] = await pool.query("SELECT * FROM hardware_button_events ORDER BY created_at DESC LIMIT 100");
            hardware_button_events = heRows;
        } catch (e) {}
        let barangay_notifications = [];
        try {
            const [bnRows] = await pool.query("SELECT * FROM barangay_notifications ORDER BY created_at DESC LIMIT 100");
            barangay_notifications = bnRows;
        } catch (e) {}
        return { users, incidents: parsedIncidents, responders, broadcasts, rescue_vehicles, rescue_vehicle_assignments, water_devices, flood_zones, barangay_assistance_requests, hardware_devices, hardware_button_events, barangay_notifications };
    } else {
        const data = fs.readFileSync(JSON_DB_FILE, 'utf8');
        const parsed = JSON.parse(data);
        if (!parsed.incidents) parsed.incidents = parsed.emergencies || [];
        if (!parsed.messages) parsed.messages = [];
        if (!parsed.flood_zones) parsed.flood_zones = [];
        if (!parsed.barangay_assistance_requests) parsed.barangay_assistance_requests = [];
        if (!parsed.rescue_vehicles) parsed.rescue_vehicles = [];
        parsed.rescue_vehicles = parsed.rescue_vehicles
            .filter(v => v.is_active === undefined || v.is_active === 1 || v.is_active === true)
            .map(v => ({
                ...v,
                plate_number: v.plate_number || v.number || '',
                number: v.plate_number || v.number || '',
                barangay: v.barangay || v.agency || 'Pozorrubio'
            }));
        if (!parsed.rescue_vehicle_assignments) parsed.rescue_vehicle_assignments = [];
        if (!parsed.hardware_devices || parsed.hardware_devices.length === 0) {
            parsed.hardware_devices = [
                { device_id: 'ALERTO-BRGY-BUNEG-01', secret_token: 'brgy_buneg_secret_key_123', barangay: 'Buneg', last_connection: null, last_press: null, status: 'online' },
                { device_id: 'ALERTO-DEMO-01', secret_token: 'demo_secret_key_123', barangay: 'Buneg', last_connection: null, last_press: null, status: 'online' },
                { device_id: 'ALERTO-BRGY-POBLACION-01', secret_token: 'brgy_poblacion_secret_key_123', barangay: 'Poblacion I', last_connection: null, last_press: null, status: 'online' }
            ];
        }
        if (!parsed.hardware_button_events) parsed.hardware_button_events = [];
        if (!parsed.barangay_notifications) parsed.barangay_notifications = [];
        return parsed;
    }
}

async function saveDBState(state) {
    if (!state) return;
    try {
        fs.writeFileSync(JSON_DB_FILE, JSON.stringify(state, null, 4));
    } catch (e) {
        console.error("Error saving DB state:", e);
    }
}

async function registerUser(phone, pin, name) {
    if (useMySQL) {
        const [exists] = await pool.query("SELECT * FROM users WHERE phone = ?", [phone]);
        if (exists.length > 0) return false;
        
        await pool.query("INSERT INTO users (phone, pin, name, type) VALUES (?, ?, ?, 'citizen')", [phone, pin, name]);
        return true;
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        const exists = db.users.find(u => u.phone === phone);
        if (exists) return false;
        
        db.users.push({ phone, pin, name, type: 'citizen' });
        fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        return true;
    }
}

function normalizeBarangayName(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let cleaned = raw.trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim();
    if (!cleaned) return null;
    if (barangayService && Array.isArray(barangayService.barangaysData)) {
        const exact = barangayService.barangaysData.find(b => b.name.toLowerCase() === cleaned.toLowerCase());
        if (exact) return exact.name;
        const partial = barangayService.barangaysData.find(b => cleaned.toLowerCase().includes(b.name.toLowerCase()));
        if (partial) return partial.name;
    }
    return cleaned;
}

async function addIncident(report) {
    if (report.barangay) {
        report.barangay = normalizeBarangayName(report.barangay) || report.barangay;
    }

    // 1. Authoritatively resolve barangay from GPS only if not explicitly selected/provided by user
    if (!report.barangay && report.lat && report.lng) {
        const pozBgy = barangayService.findPozorrubioBarangay(Number(report.lat), Number(report.lng));
        if (pozBgy && pozBgy.name) {
            console.log(`[Incident Location] GPS (${report.lat}, ${report.lng}) mapped authoritatively to Barangay: ${pozBgy.name}`);
            report.barangay = pozBgy.name;
        }
    }

    // 2. Fallback: Try to get reporter's barangay from user profile if missing
    if (!report.barangay && (report.reporterPhone || report.reporterId)) {
        if (useMySQL && pool) {
            if (report.reporterPhone) {
                const [u] = await pool.query("SELECT barangay, address FROM users WHERE phone = ?", [report.reporterPhone]);
                if (u.length > 0) report.barangay = normalizeBarangayName(u[0].barangay || u[0].address);
            }
            if (!report.barangay && report.reporterId) {
                const [u] = await pool.query("SELECT barangay, address FROM users WHERE id = ?", [report.reporterId]);
                if (u.length > 0) report.barangay = normalizeBarangayName(u[0].barangay || u[0].address);
            }
        } else {
            try {
                const dbState = await getDBState();
                const u = (dbState.users || []).find(user => 
                    (report.reporterPhone && user.phone === report.reporterPhone) ||
                    (report.reporterId && String(user.id) === String(report.reporterId))
                );
                if (u) report.barangay = normalizeBarangayName(u.barangay || u.address);
            } catch(e) {}
        }
    }

    // 3. Determine assigned agency based on category (evaluated for both MySQL and JSON DB)
    let assigned_agency = 'MDRRMO'; // default
    if (report.category) {
        const cat = report.category.toLowerCase();
        if (cat === 'fire') {
            assigned_agency = 'BFP';
        } else if (cat === 'crime' || cat === 'police') {
            assigned_agency = 'PNP';
        } else if (cat === 'barangay') {
            assigned_agency = 'Barangay';
        } else {
            assigned_agency = 'MDRRMO';
        }
    }
    report.assigned_agency = assigned_agency;

    // 4. Ensure timestamps are BIGINT
    let safeCreatedAt = Date.now();
    if (report.createdAt) {
        if (typeof report.createdAt === 'number') {
            safeCreatedAt = report.createdAt;
        } else if (typeof report.createdAt === 'string') {
            const parsed = Number(report.createdAt);
            if (!isNaN(parsed) && parsed > 0) {
                safeCreatedAt = parsed;
            } else {
                const dateParsed = Date.parse(report.createdAt);
                safeCreatedAt = !isNaN(dateParsed) ? dateParsed : Date.now();
            }
        }
    }
    report.createdAt = safeCreatedAt;

    if (useMySQL) {
        // Try to resolve reporterId from reporterPhone if not provided
        let reporterId = report.reporterId || null;
        if (!reporterId && report.reporterPhone) {
            const [u] = await pool.query("SELECT id FROM users WHERE phone = ?", [report.reporterPhone]);
            if (u.length > 0) reporterId = u[0].id;
        }
        
        // Try to resolve reporterPhone from reporterId if not provided
        if (!report.reporterPhone && reporterId) {
            const [u] = await pool.query("SELECT phone FROM users WHERE id = ?", [reporterId]);
            if (u.length > 0 && u[0].phone) report.reporterPhone = u[0].phone;
        }

        await pool.query(
            "INSERT INTO incidents (id, category, details, media, lat, lng, reporter, reporterPhone, reporterId, createdAt, networkReceivedAt, barangay, status, assignedUnit, responseProgress, assigned_agency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE category = VALUES(category), details = VALUES(details), media = VALUES(media), lat = COALESCE(VALUES(lat), lat), lng = COALESCE(VALUES(lng), lng), barangay = COALESCE(VALUES(barangay), barangay), status = VALUES(status), assignedUnit = VALUES(assignedUnit), responseProgress = VALUES(responseProgress), assigned_agency = VALUES(assigned_agency)",
            [report.id, report.category || null, report.details, JSON.stringify(report.media || []), report.lat, report.lng, report.reporter, report.reporterPhone, reporterId, report.createdAt, report.networkReceivedAt, report.barangay || null, report.status, report.assignedUnit, report.responseProgress || null, report.assigned_agency]
        );
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        if (!db.incidents) db.incidents = db.emergencies || [];
        const index = db.incidents.findIndex(i => i.id === report.id);
        if (index > -1) {
            db.incidents[index] = report;
        } else {
            db.incidents.unshift(report);
        }
        fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
    }
}

async function updateIncidentAndResponder(incidentId, responderId, status, responderStatus) {
    if (useMySQL) {
        await pool.query("UPDATE incidents SET status = ?, assignedUnit = ? WHERE id = ?", [status, responderId, incidentId]);
        
        if (responderStatus === 'available') {
            await pool.query("UPDATE responders SET status = ?, lat = COALESCE(base_lat, lat), lng = COALESCE(base_lng, lng) WHERE id = ?", [responderStatus, responderId]);
        } else {
            await pool.query("UPDATE responders SET status = ? WHERE id = ?", [responderStatus, responderId]);
        }
        
        const [inc] = await pool.query("SELECT * FROM incidents WHERE id = ?", [incidentId]);
        const [rep] = await pool.query("SELECT * FROM responders WHERE id = ?", [responderId]);
        return { incident: inc[0], responder: rep[0] };
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        const incident = db.incidents.find(i => i.id === incidentId);
        const responder = db.responders.find(r => r.id === responderId);
        
        if (incident && responder) {
            incident.status = status;
            incident.assignedUnit = responderId;
            responder.status = responderStatus;
            
            if (responderStatus === 'available') {
                responder.lat = responder.base_lat !== undefined ? responder.base_lat : responder.lat;
                responder.lng = responder.base_lng !== undefined ? responder.base_lng : responder.lng;
            }
            
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            return { incident, responder };
        }
        return null;
    }
}

async function updateResponderGPS(responderId, lat, lng) {
    if (useMySQL) {
        await pool.query("UPDATE responders SET lat = ?, lng = ? WHERE id = ?", [lat, lng, responderId]);
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        const responder = db.responders.find(r => r.id === responderId);
        if (responder) {
            responder.lat = lat;
            responder.lng = lng;
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }
    }
}

async function saveBroadcast(broadcast) {
    if (useMySQL) {
        await pool.query(
            "INSERT INTO broadcasts (id, title, category, message, timestamp) VALUES (?, ?, ?, ?, ?)",
            [broadcast.id, broadcast.title, broadcast.category, broadcast.message, broadcast.timestamp]
        );
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        db.broadcasts.unshift(broadcast);
        fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
    }
}

// 3. API Endpoints
app.get('/api/db-type', (req, res) => {
    res.json({ type: useMySQL ? 'mysql' : 'json' });
});

app.get('/api/db-state', async (req, res) => {
    try {
        const state = await getDBState();
        res.json(state);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- Register RBAC APIs ---
require('./routes_rbac.js')(app, getDBState, pool, useMySQL);

// Shared Authoritative Reverse Geocoding API endpoint
app.get('/api/geocode/reverse', async (req, res) => {
    try {
        const lat = parseFloat(req.query.lat);
        const lng = parseFloat(req.query.lng || req.query.lon);
        if (isNaN(lat) || isNaN(lng)) {
            return res.status(400).json({ success: false, error: "Valid 'lat' and 'lng' query parameters are required." });
        }
        const result = await barangayService.resolveLocation(lat, lng);
        res.json(result);
    } catch (e) {
        console.error("Geocoding reverse endpoint error:", e);
        res.status(500).json({ success: false, error: e.message });
    }
});

app.get('/api/incidents', async (req, res) => {
    try {
        const state = await getDBState();
        res.json({ incidents: state.incidents });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/responders', async (req, res) => {
    try {
        const state = await getDBState();
        res.json({ responders: state.responders });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/broadcasts', async (req, res) => {
    try {
        const state = await getDBState();
        res.json({ broadcasts: state.broadcasts });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- Secure Authentication Endpoints ---

// Helper function to generate 6-digit OTP
function generateOTP() {
    return String(100000 + Math.floor(Math.random() * 900000));
}

// Helper function to send OTP via Email (Nodemailer) or SMS (Twilio)
async function sendOTP(target, code, contextName, targetDesc) {
    // 1. Log to console regardless
    console.log(`\n======================================================\n[OTP GATEWAY] ${contextName} for (${targetDesc}): Code = ${code}\n======================================================\n`);

    const isEmail = target.includes('@');

    if (isEmail) {
        // Send via Nodemailer if SMTP is configured
        if (process.env.SMTP_USER && process.env.SMTP_PASS) {
            try {
                const transporter = nodemailer.createTransport({
                    host: process.env.SMTP_HOST || 'smtp.gmail.com',
                    port: process.env.SMTP_PORT || 465,
                    secure: (process.env.SMTP_PORT == 465 || !process.env.SMTP_PORT), // true for 465, false for 587
                    auth: {
                        user: process.env.SMTP_USER,
                        pass: process.env.SMTP_PASS
                    }
                });
                await transporter.sendMail({
                    from: process.env.SMTP_FROM || '"ALERTO POZ" <noreply@alerto.pozorrubio.gov.ph>',
                    to: target,
                    subject: 'ALERTO POZ - Verification Code',
                    text: `Your Alerto verification code is: ${code}. This code will expire in 5 minutes.`
                });
                console.log(`[SMTP] Email OTP sent to ${target}`);
            } catch (err) {
                console.error(`[SMTP] Failed to send email to ${target}:`, err.message);
            }
        } else {
            console.log(`[SMTP] Skipped sending to ${target} (SMTP credentials not configured)`);
        }
    } else {
        // Send via Twilio if configured
        if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) {
            try {
                const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
                await client.messages.create({
                    body: `Your Alerto verification code is: ${code}. This code will expire in 5 minutes.`,
                    from: process.env.TWILIO_PHONE_NUMBER,
                    to: target.startsWith('0') ? '+63' + target.substring(1) : target // naive PH number conversion
                });
                console.log(`[Twilio] SMS OTP sent to ${target}`);
            } catch (err) {
                console.error(`[Twilio] Failed to send SMS to ${target}:`, err.message);
            }
        } else {
            console.log(`[Twilio] Skipped sending to ${target} (Twilio credentials not configured)`);
        }
    }
}

// 1. User Registration (active = 0, requires OTP)
app.post('/api/auth/register', async (req, res) => {
    try {
        const { name, email, phone, password, registrationMethod } = req.body;
        
        if (!name || !password || !registrationMethod) {
            return res.status(400).json({ error: "All required fields must be completed." });
        }

        if (registrationMethod === 'email' && !email) {
            return res.status(400).json({ error: "Email address is required." });
        }
        
        if (registrationMethod === 'phone' && !phone) {
            return res.status(400).json({ error: "Phone number is required." });
        }

        // Email format validation
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: "Invalid email address format." });
        }

        // Phone format validation
        if (phone && !/^(09|\+639)\d{9}$/.test(phone)) {
            return res.status(400).json({ error: "Invalid mobile number format. Must starts with 09 or +639." });
        }

        // Password requirements: 8+ chars, 1 uppercase, 1 lowercase, 1 digit, 1 symbol
        const pRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{8,}$/;
        if (!pRegex.test(password)) {
            return res.status(400).json({ error: "Password does not meet complexity requirements." });
        }

        const hashedPassword = bcrypt.hashSync(password, 10);
        const otpCode = generateOTP();
        const otpExpires = Date.now() + 5 * 60 * 1000; // 5 mins

        if (useMySQL) {
            // Check duplicates and unverified accounts
            let existingUser = null;
            if (email) {
                const [existsEmail] = await pool.query("SELECT * FROM users WHERE email = ?", [email]);
                if (existsEmail.length > 0) {
                    if (existsEmail[0].active) return res.status(400).json({ error: "Email address already registered." });
                    existingUser = existsEmail[0];
                }
            }
            if (!existingUser && phone) {
                const [existsPhone] = await pool.query("SELECT * FROM users WHERE phone = ?", [phone]);
                if (existsPhone.length > 0) {
                    if (existsPhone[0].active) return res.status(400).json({ error: "Mobile number already registered." });
                    existingUser = existsPhone[0];
                }
            }

            if (existingUser) {
                // Update unverified user with new details and new OTP
                try {
                    await pool.query("ALTER TABLE users ADD COLUMN id_verification_status VARCHAR(30) DEFAULT 'approved'");
                } catch (e) {}
                try {
                    await pool.query("ALTER TABLE users ADD COLUMN id_verified TINYINT NOT NULL DEFAULT 1");
                } catch (e) {}
                await pool.query(
                    "UPDATE users SET name = ?, email = ?, phone = ?, password = ?, otp_code = ?, otp_expires = ?, otp_type = 'register', id_verification_status = 'Unsubmitted', id_verified = 0 WHERE id = ?",
                    [name, email || null, phone || null, hashedPassword, otpCode, otpExpires, existingUser.id]
                );
            } else {
                try {
                    await pool.query("ALTER TABLE users ADD COLUMN id_verification_status VARCHAR(30) DEFAULT 'approved'");
                } catch (e) {}
                try {
                    await pool.query("ALTER TABLE users ADD COLUMN id_verified TINYINT NOT NULL DEFAULT 1");
                } catch (e) {}
                await pool.query(
                    "INSERT INTO users (name, email, phone, password, active, otp_code, otp_expires, otp_type, id_verification_status, id_verified) VALUES (?, ?, ?, ?, 0, ?, ?, 'register', 'Unsubmitted', 0)",
                    [name, email || null, phone || null, hashedPassword, otpCode, otpExpires]
                );
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            let existingUser = null;
            if (email) {
                existingUser = db.users.find(u => u.email === email);
                if (existingUser && existingUser.active) return res.status(400).json({ error: "Email address already registered." });
            }
            if (!existingUser && phone) {
                existingUser = db.users.find(u => u.phone === phone);
                if (existingUser && existingUser.active) return res.status(400).json({ error: "Mobile number already registered." });
            }

            if (existingUser) {
                existingUser.name = name;
                existingUser.email = email || null;
                existingUser.phone = phone || null;
                existingUser.password = hashedPassword;
                existingUser.otp_code = otpCode;
                existingUser.otp_expires = otpExpires;
                existingUser.otp_type = 'register';
                existingUser.id_verification_status = 'Unsubmitted';
                existingUser.id_verified = 0;
            } else {
                const maxId = db.users.reduce((acc, u) => Math.max(acc, Number(u.id) || 0), 0);
                db.users.push({
                    id: maxId + 1,
                    name,
                    email: email || null,
                    phone: phone || null,
                    password: hashedPassword,
                    type: 'citizen',
                    active: 0,
                    otp_code: otpCode,
                    otp_expires: otpExpires,
                    otp_type: 'register',
                    id_verification_status: 'Unsubmitted',
                    id_verified: 0
                });
            }
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        // Send real OTP
        const targetDesc = email ? `Email to ${email}` : `SMS to ${phone}`;
        await sendOTP(email || phone, otpCode, `REGISTER OTP for ${name}`, targetDesc);

        res.json({ success: true, otpRequired: true, target: email || phone, otpDevVal: otpCode });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 2a. Responder Sign In (Direct login without OTP for rapid field access)
app.post('/api/auth/responder-login', async (req, res) => {
    try {
        const { loginId, password } = req.body;
        if (!loginId || !password) {
            return res.status(400).json({ error: "All required fields must be completed." });
        }

        let user = null;
        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM users WHERE (email = ? OR phone = ?) AND type = 'responder'", [loginId, loginId]);
            if (rows.length > 0) user = rows[0];
        }

        if (!user) {
            return res.status(400).json({ error: "Invalid responder credentials." });
        }

        // Verify password
        const isMatch = bcrypt.compareSync(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ error: "Invalid responder credentials." });
        }

        // Fetch associated unit details
        let unitDetails = null;
        if (user.unit_id) {
            const [units] = await pool.query("SELECT * FROM responders WHERE id = ?", [user.unit_id]);
            if (units.length > 0) unitDetails = units[0];
        }

        res.json({
            success: true,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                type: user.type,
                unit_id: user.unit_id,
                unit_details: unitDetails,
                profile_image: user.profile_image,
                first_name: user.first_name,
                middle_name: user.middle_name,
                last_name: user.last_name,
                suffix: user.suffix,
                birthdate: user.birthdate,
                gender: user.gender,
                address: user.address,
                barangay: user.barangay,
                active: user.active
            }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 2b. User Sign In (Verify credentials -> Generate OTP -> 2FA Verification required)
app.post('/api/auth/login', async (req, res) => {
    try {
        const { loginId, password } = req.body;
        if (!loginId || !password) {
            return res.status(400).json({ error: "All required fields must be completed." });
        }

        let user = null;
        if (useMySQL) {
            try {
                const [rows] = await pool.query("SELECT * FROM users WHERE email = ? OR phone = ?", [loginId, loginId]);
                if (rows.length > 0) user = rows[0];
            } catch (dbErr) {
                console.warn("MySQL connection lost during login. Falling back to JSON simulation.", dbErr.message);
                useMySQL = false;
                const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                user = db.users.find(u => u.email === loginId || u.phone === loginId);
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            user = db.users.find(u => u.email === loginId || u.phone === loginId);
        }

        if (!user) {
            return res.status(400).json({ error: "Invalid email/mobile number or password." });
        }
        // Verify password
        const isMatch = bcrypt.compareSync(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ error: "Invalid email/mobile number or password." });
        }

        if (user.active) {
            // User is already verified. Skip OTP and generate session token immediately.
            const sessionToken = `alerto-session-${user.id}-${Date.now()}`;
            return res.json({
                success: true,
                otpRequired: false,
                user: await formatUserObject(user),
                token: sessionToken
            });
        }

        // Generate 2FA login OTP for unverified users
        const otpCode = generateOTP();
        const otpExpires = Date.now() + 5 * 60 * 1000; // 5 mins
        const otpType = 'register';

        if (useMySQL) {
            await pool.query(
                "UPDATE users SET otp_code = ?, otp_expires = ?, otp_type = ? WHERE id = ?",
                [otpCode, otpExpires, otpType, user.id]
            );
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = db.users.find(x => x.id === user.id);
            if (u) {
                u.otp_code = otpCode;
                u.otp_expires = otpExpires;
                u.otp_type = otpType;
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }

        // Send real OTP
        const targetDesc = user.email && loginId.includes('@') ? `Email to ${user.email}` : `SMS to ${user.phone}`;
        await sendOTP(loginId.includes('@') ? user.email : user.phone, otpCode, `REGISTRATION OTP for ${user.name}`, targetDesc);

        res.json({ success: true, otpRequired: true, target: user.email || user.phone, otpDevVal: otpCode, userActive: user.active });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- Terms and Conditions Agreement Configuration & Helpers ---
const DEFAULT_TERMS_VERSION = process.env.TERMS_VERSION || 'ALERTO_POZ_TERMS_V1';
const DEFAULT_PRIVACY_VERSION = process.env.PRIVACY_VERSION || 'ALERTO_POZ_PRIVACY_V1';
const DEFAULT_TERMS_EFFECTIVE_DATE = process.env.TERMS_EFFECTIVE_DATE || 'October 29, 2026';

app.locals.currentTermsVersion = DEFAULT_TERMS_VERSION;
app.locals.currentPrivacyVersion = DEFAULT_PRIVACY_VERSION;
app.locals.termsEffectiveDate = DEFAULT_TERMS_EFFECTIVE_DATE;

function getCurrentTermsConfig() {
    return {
        requiredVersion: app.locals.currentTermsVersion || DEFAULT_TERMS_VERSION,
        privacyVersion: app.locals.currentPrivacyVersion || DEFAULT_PRIVACY_VERSION,
        effectiveDate: app.locals.termsEffectiveDate || DEFAULT_TERMS_EFFECTIVE_DATE
    };
}

async function ensureAgreementTable() {
    if (!useMySQL || !pool) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS user_agreement_acceptances (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            terms_version VARCHAR(64) NOT NULL,
            privacy_version VARCHAR(64) NOT NULL DEFAULT 'ALERTO_POZ_PRIVACY_V1',
            status VARCHAR(20) NOT NULL DEFAULT 'accepted',
            accepted_at BIGINT NOT NULL,
            accepted_at_iso VARCHAR(40) NOT NULL,
            ip_address VARCHAR(100) NULL,
            user_agent TEXT NULL,
            UNIQUE KEY uniq_user_terms_version (user_id, terms_version),
            INDEX idx_user_id (user_id)
        );
    `);
}

async function getUserTermsAcceptance(userId, overrideRequiredVersion) {
    const config = getCurrentTermsConfig();
    const requiredVersion = overrideRequiredVersion || config.requiredVersion;
    const privacyVersion = config.privacyVersion;
    const effectiveDate = config.effectiveDate;

    let matchingRecord = null;
    let latestRecord = null;

    if (useMySQL && pool) {
        try {
            await ensureAgreementTable();
            const [rows] = await pool.query(
                "SELECT * FROM user_agreement_acceptances WHERE user_id = ? AND status = 'accepted' ORDER BY accepted_at DESC, id DESC",
                [userId]
            );
            if (rows.length > 0) {
                latestRecord = rows[0];
                matchingRecord = rows.find(r => r.terms_version === requiredVersion) || null;
            }
        } catch (e) {
            console.error("Error querying user_agreement_acceptances:", e.message);
        }
    } else {
        try {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const records = (db.agreement_acceptances || [])
                .filter(r => Number(r.user_id) === Number(userId) && r.status === 'accepted')
                .sort((a, b) => Number(b.accepted_at || 0) - Number(a.accepted_at || 0));
            if (records.length > 0) {
                latestRecord = records[0];
                matchingRecord = records.find(r => r.terms_version === requiredVersion) || null;
            }
        } catch (e) {
            console.error("Error reading agreement_acceptances from JSON DB:", e.message);
        }
    }

    return {
        userId: Number(userId),
        requiredVersion,
        privacyVersion,
        effectiveDate,
        accepted: Boolean(matchingRecord),
        status: matchingRecord ? 'accepted' : 'pending',
        acceptedVersion: matchingRecord ? matchingRecord.terms_version : (latestRecord ? latestRecord.terms_version : null),
        acceptedPrivacyVersion: matchingRecord ? matchingRecord.privacy_version : (latestRecord ? latestRecord.privacy_version : null),
        acceptedAt: matchingRecord ? Number(matchingRecord.accepted_at) : null,
        acceptedAtIso: matchingRecord ? matchingRecord.accepted_at_iso : null
    };
}

async function recordUserTermsAcceptance(userId, termsVersion, privacyVersion, req) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const ipAddress = (req && (req.headers['x-forwarded-for'] || req.socket?.remoteAddress)) || null;
    const userAgent = (req && req.headers['user-agent']) || null;
    const resolvedPrivacyVersion = privacyVersion || getCurrentTermsConfig().privacyVersion;

    if (useMySQL && pool) {
        await ensureAgreementTable();
        const [existing] = await pool.query(
            "SELECT * FROM user_agreement_acceptances WHERE user_id = ? AND terms_version = ? AND status = 'accepted' LIMIT 1",
            [userId, termsVersion]
        );
        if (existing.length === 0) {
            await pool.query(
                `INSERT INTO user_agreement_acceptances
                 (user_id, terms_version, privacy_version, status, accepted_at, accepted_at_iso, ip_address, user_agent)
                 VALUES (?, ?, ?, 'accepted', ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE status = 'accepted', privacy_version = VALUES(privacy_version)`,
                [userId, termsVersion, resolvedPrivacyVersion, nowMs, nowIso, ipAddress, userAgent]
            );
            try {
                await pool.query(
                    "UPDATE users SET terms_accepted_version = ?, terms_accepted_at = ?, privacy_accepted_version = ?, terms_status = 'accepted' WHERE id = ?",
                    [termsVersion, nowMs, resolvedPrivacyVersion, userId]
                );
            } catch (e) {}
            await logActivity(userId, `Accepted Terms and Conditions (${termsVersion})`, req);
        }
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        if (!db.agreement_acceptances) db.agreement_acceptances = [];
        const existing = db.agreement_acceptances.find(
            r => Number(r.user_id) === Number(userId) && r.terms_version === termsVersion && r.status === 'accepted'
        );
        if (!existing) {
            db.agreement_acceptances.push({
                id: db.agreement_acceptances.length + 1,
                user_id: Number(userId),
                terms_version: termsVersion,
                privacy_version: resolvedPrivacyVersion,
                status: 'accepted',
                accepted_at: nowMs,
                accepted_at_iso: nowIso,
                ip_address: ipAddress,
                user_agent: userAgent
            });
            const u = db.users.find(x => Number(x.id) === Number(userId));
            if (u) {
                u.terms_accepted_version = termsVersion;
                u.terms_accepted_at = nowMs;
                u.privacy_accepted_version = resolvedPrivacyVersion;
                u.terms_status = 'accepted';
            }
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }
    }

    return await getUserTermsAcceptance(userId, termsVersion);
}

function extractHintUserFromRequest(req) {
    try {
        const rawHeader = (req && req.headers && req.headers['x-user-context']) || '';
        if (rawHeader && typeof rawHeader === 'string') {
            const decoded = Buffer.from(rawHeader, 'base64').toString('utf8');
            const parsed = JSON.parse(decoded);
            if (parsed && typeof parsed === 'object') return parsed;
        }
        if (req && req.body && req.body.user && typeof req.body.user === 'object') {
            return req.body.user;
        }
    } catch (e) {}
    return null;
}

async function resolveOrRestoreSessionUser(userId, req, isSessionToken = false) {
    const numericId = Number(userId);
    if (isNaN(numericId) || numericId <= 0) return null;

    const hintUser = extractHintUserFromRequest(req);
    let user = null;

    if (useMySQL && pool) {
        try {
            const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [numericId]);
            if (rows.length > 0) user = rows[0];
            if (!user && hintUser && Number(hintUser.id) === numericId && (hintUser.email || hintUser.phone)) {
                const [byContact] = await pool.query(
                    "SELECT * FROM users WHERE (email IS NOT NULL AND email = ?) OR (phone IS NOT NULL AND phone = ?) LIMIT 1",
                    [hintUser.email || '', hintUser.phone || '']
                );
                if (byContact.length > 0) user = byContact[0];
            }
            if (user && !user.active && isSessionToken) {
                await pool.query("UPDATE users SET active = 1 WHERE id = ?", [user.id]);
                user.active = 1;
            }
            if (!user && isSessionToken) {
                const name = (hintUser && hintUser.name) ? String(hintUser.name) : `Citizen #${numericId}`;
                const email = (hintUser && hintUser.email) ? String(hintUser.email) : null;
                const phone = (hintUser && hintUser.phone) ? String(hintUser.phone) : null;
                const type = (hintUser && hintUser.type) ? String(hintUser.type) : 'citizen';
                const verStatus = (hintUser && (hintUser.verification_status || hintUser.id_verification_status))
                    ? normalizeVerificationStatus(hintUser.verification_status || hintUser.id_verification_status, true)
                    : 'Approved';
                const idVerified = (hintUser && hintUser.id_verified === false) ? 0 : 1;
                try {
                    await pool.query(
                        "INSERT IGNORE INTO users (id, name, email, phone, password, type, active, id_verification_status, id_verified) VALUES (?, ?, ?, ?, '', ?, 1, ?, ?)",
                        [numericId, name, email, phone, type, verStatus, idVerified]
                    );
                    const [inserted] = await pool.query("SELECT * FROM users WHERE id = ?", [numericId]);
                    if (inserted.length > 0) user = inserted[0];
                } catch (e) {}
                if (!user) {
                    user = {
                        id: numericId,
                        name,
                        email,
                        phone,
                        type,
                        active: 1,
                        id_verification_status: verStatus,
                        id_verified: idVerified
                    };
                }
            }
        } catch (e) {
            console.error("Error resolving session user in MySQL:", e.message);
        }
    } else {
        try {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!db.users) db.users = [];
            user = db.users.find(u => Number(u.id) === numericId) || null;
            if (!user && hintUser && Number(hintUser.id) === numericId && (hintUser.email || hintUser.phone)) {
                user = db.users.find(u =>
                    (hintUser.email && u.email === hintUser.email) ||
                    (hintUser.phone && u.phone === hintUser.phone)
                ) || null;
            }
            if (user && !user.active && isSessionToken) {
                user.active = 1;
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
            if (!user && isSessionToken) {
                const verStatus = (hintUser && (hintUser.verification_status || hintUser.id_verification_status))
                    ? normalizeVerificationStatus(hintUser.verification_status || hintUser.id_verification_status, true)
                    : 'Approved';
                const idVerified = (hintUser && hintUser.id_verified === false) ? 0 : 1;
                const restoredUser = {
                    id: numericId,
                    name: (hintUser && hintUser.name) ? String(hintUser.name) : `Citizen #${numericId}`,
                    email: (hintUser && hintUser.email) ? String(hintUser.email) : null,
                    phone: (hintUser && hintUser.phone) ? String(hintUser.phone) : null,
                    password: '',
                    type: (hintUser && hintUser.type) ? String(hintUser.type) : 'citizen',
                    active: 1,
                    id_verification_status: verStatus,
                    id_verified: idVerified
                };
                db.users.push(restoredUser);
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
                user = restoredUser;
            }
        } catch (e) {
            console.error("Error resolving session user in JSON DB:", e.message);
        }
    }

    return user;
}

async function authenticateMobileUser(req, res, next) {
    try {
        const authHeader = req.headers['authorization'] || '';
        const token = authHeader.startsWith('Bearer ')
            ? authHeader.slice(7).trim()
            : (req.headers['x-auth-token'] || req.query.token || '').toString().trim();

        if (!token) {
            return res.status(401).json({ success: false, error: "Authentication token required." });
        }

        let userId = null;
        let isSessionToken = false;
        if (token.startsWith('alerto-session-')) {
            const parts = token.split('-');
            if (parts.length < 4) {
                return res.status(401).json({ success: false, error: "Malformed session token." });
            }
            const parsedId = parseInt(parts[2], 10);
            const parsedTs = parseInt(parts[3], 10);
            if (isNaN(parsedId) || parsedId <= 0 || isNaN(parsedTs) || parsedTs <= 0) {
                return res.status(401).json({ success: false, error: "Invalid session token." });
            }
            userId = parsedId;
            isSessionToken = parsedTs >= 1000000000000;
        } else {
            const jwt = require('jsonwebtoken');
            const { JWT_SECRET } = require('./middleware/auth.js');
            try {
                const decoded = jwt.verify(token, JWT_SECRET);
                userId = decoded.id;
            } catch (jwtErr) {
                return res.status(401).json({ success: false, error: "Invalid or expired authentication token." });
            }
        }

        const user = await resolveOrRestoreSessionUser(userId, req, isSessionToken);

        if (!user || !user.active) {
            return res.status(401).json({ success: false, error: "User account is inactive or not found." });
        }

        req.authUser = user;
        next();
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
}

// --- ID Verification Configuration, Private Storage & Helpers ---
const VALID_ID_TYPES = [
    "Barangay ID",
    "School ID",
    "Passport",
    "Driver's License",
    "SSS",
    "Voter's ID",
    "PhilID (National ID)"
];

const PRIVATE_ID_UPLOAD_DIR = path.join(__dirname, 'private_uploads', 'id_verifications');
if (!fs.existsSync(PRIVATE_ID_UPLOAD_DIR)) {
    fs.mkdirSync(PRIVATE_ID_UPLOAD_DIR, { recursive: true });
}

const idVerificationStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        if (!fs.existsSync(PRIVATE_ID_UPLOAD_DIR)) {
            fs.mkdirSync(PRIVATE_ID_UPLOAD_DIR, { recursive: true });
        }
        cb(null, PRIVATE_ID_UPLOAD_DIR);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
        const uniqueSuffix = Date.now() + '-' + crypto.randomBytes(8).toString('hex');
        cb(null, `id-doc-${uniqueSuffix}${ext}`);
    }
});

const uploadIdVerification = multer({
    storage: idVerificationStorage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB maximum
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        const validExt = ['.png', '.jpg', '.jpeg'].includes(ext);
        const validMime = ['image/png', 'image/jpeg', 'image/jpg'].includes((file.mimetype || '').toLowerCase());
        const isOctetWithValidExt = file.mimetype === 'application/octet-stream' && validExt;

        if (validExt && (validMime || isOctetWithValidExt)) {
            cb(null, true);
        } else {
            cb(new Error("Invalid file type. Only PNG and JPG/JPEG images are allowed."));
        }
    }
});

function validateIdImageBuffer(filePath, originalName) {
    try {
        if (!fs.existsSync(filePath)) {
            return { valid: false, error: "Uploaded file could not be read." };
        }
        const stat = fs.statSync(filePath);
        if (stat.size <= 0) {
            return { valid: false, error: "Uploaded image file is empty." };
        }
        if (stat.size > 5 * 1024 * 1024) {
            return { valid: false, error: "File size exceeds the 5 MB maximum limit." };
        }
        const ext = path.extname(originalName || filePath).toLowerCase();
        if (!['.png', '.jpg', '.jpeg'].includes(ext)) {
            return { valid: false, error: "Invalid file type. Only PNG and JPG/JPEG images are allowed." };
        }
        const fd = fs.openSync(filePath, 'r');
        const header = Buffer.alloc(8);
        const bytesRead = fs.readSync(fd, header, 0, 8, 0);
        fs.closeSync(fd);
        if (bytesRead < 3) {
            return { valid: false, error: "Invalid or corrupted image file." };
        }
        const isPng = bytesRead >= 4 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4E && header[3] === 0x47;
        const isJpeg = header[0] === 0xFF && header[1] === 0xD8 && header[2] === 0xFF;
        if (!isPng && !isJpeg) {
            return { valid: false, error: "Invalid file format. Only genuine PNG and JPG/JPEG images are allowed." };
        }
        return {
            valid: true,
            size: stat.size,
            mimeType: isPng ? 'image/png' : 'image/jpeg'
        };
    } catch (e) {
        return { valid: false, error: "Failed to validate uploaded image." };
    }
}

function safeUnlinkPrivateFile(filePath) {
    if (!filePath) return;
    try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (e) {}
}

function normalizeVerificationStatus(rawStatus, fallbackApproved = true) {
    if (!rawStatus) return fallbackApproved ? 'Approved' : 'Unsubmitted';
    const lower = String(rawStatus).trim().toLowerCase();
    if (lower === 'pending') return 'Pending';
    if (lower === 'approved') return 'Approved';
    if (lower === 'rejected') return 'Rejected';
    if (lower === 'unsubmitted' || lower === 'not_submitted' || lower === 'none') return 'Unsubmitted';
    return fallbackApproved ? 'Approved' : 'Unsubmitted';
}

async function ensureIdVerificationTable() {
    if (!useMySQL || !pool) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS id_verifications (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL UNIQUE,
            id_type VARCHAR(100) NOT NULL,
            front_image_path VARCHAR(255) NOT NULL,
            back_image_path VARCHAR(255) NOT NULL,
            front_mime_type VARCHAR(50) NULL,
            back_mime_type VARCHAR(50) NULL,
            front_file_size INT NULL,
            back_file_size INT NULL,
            status VARCHAR(30) NOT NULL DEFAULT 'Pending',
            rejection_reason TEXT NULL,
            submitted_at BIGINT NOT NULL,
            submitted_at_iso VARCHAR(40) NOT NULL,
            reviewed_at BIGINT NULL,
            reviewed_by INT NULL,
            updated_at BIGINT NOT NULL,
            INDEX idx_user_id (user_id),
            INDEX idx_status (status)
        );
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS private_id_files (
            filename VARCHAR(255) PRIMARY KEY,
            user_id INT NOT NULL,
            mime_type VARCHAR(100) NOT NULL,
            data LONGBLOB NOT NULL,
            created_at BIGINT NOT NULL,
            INDEX idx_user_id (user_id)
        );
    `);
}

async function getUserIdVerification(userOrId) {
    let user = null;
    let userId = null;

    if (typeof userOrId === 'object' && userOrId !== null) {
        user = userOrId;
        userId = Number(userOrId.id);
    } else {
        userId = Number(userOrId);
    }

    let record = null;
    if (useMySQL && pool) {
        try {
            await ensureIdVerificationTable();
            if (!user && userId) {
                const [uRows] = await pool.query("SELECT * FROM users WHERE id = ?", [userId]);
                if (uRows.length > 0) user = uRows[0];
            }
            if (userId) {
                const [rows] = await pool.query("SELECT * FROM id_verifications WHERE user_id = ? LIMIT 1", [userId]);
                if (rows.length > 0) record = rows[0];
            }
        } catch (e) {
            console.error("Error querying id_verifications:", e.message);
        }
    } else {
        try {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!user && userId) {
                user = (db.users || []).find(u => Number(u.id) === Number(userId)) || null;
            }
            if (userId && db.id_verifications) {
                record = db.id_verifications.find(r => Number(r.user_id) === Number(userId)) || null;
            }
        } catch (e) {
            console.error("Error reading id_verifications from JSON DB:", e.message);
        }
    }

    let status = 'Approved';
    if (user && user.type && user.type !== 'citizen') {
        status = 'Approved';
    } else if (record && record.status) {
        status = normalizeVerificationStatus(record.status, false);
    } else if (user && user.id_verification_status) {
        status = normalizeVerificationStatus(user.id_verification_status, true);
    } else if (user && user.id_verified !== undefined && user.id_verified !== null) {
        status = (user.id_verified === 1 || user.id_verified === true) ? 'Approved' : 'Unsubmitted';
    } else if (user) {
        status = user.active ? 'Approved' : 'Unsubmitted';
    }

    const idVerified = status === 'Approved';

    return {
        userId: Number(userId),
        status,
        idVerified,
        idType: record ? record.id_type : null,
        rejectionReason: record ? (record.rejection_reason || null) : null,
        submittedAt: record && record.submitted_at ? Number(record.submitted_at) : null,
        submittedAtIso: record ? (record.submitted_at_iso || null) : null,
        reviewedAt: record && record.reviewed_at ? Number(record.reviewed_at) : null,
        frontImageUrl: record ? record.front_image_path : null,
        backImageUrl: record ? record.back_image_path : null
    };
}

// Helper function to format user consistently
async function formatUserObject(user) {
    if (!user) return null;
    let mapSettings = null;
    if (useMySQL) {
        try {
            const [ms] = await pool.query("SELECT * FROM map_settings WHERE user_id = ?", [user.id]);
            if (ms.length > 0) mapSettings = ms[0];
        } catch(e) {}
    } else {
        try {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (db.map_settings) {
                mapSettings = db.map_settings.find(m => String(m.user_id) === String(user.id)) || null;
            }
        } catch(e) {}
    }

    const idVerInfo = await getUserIdVerification(user);
    const termsInfo = await getUserTermsAcceptance(user.id);

    return {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        type: user.type,
        hasPasscode: !!(user.passcode && user.passcode !== "null" && user.passcode !== "undefined" && user.passcode !== ""),
        profile_image: user.profile_image,
        first_name: user.first_name,
        middle_name: user.middle_name,
        last_name: user.last_name,
        suffix: user.suffix,
        birthdate: user.birthdate,
        gender: user.gender,
        address: user.address,
        barangay: user.barangay,
        active: user.active,
        id_verified: idVerInfo.idVerified,
        verification_status: idVerInfo.status,
        id_verification_status: idVerInfo.status,
        id_type: idVerInfo.idType,
        rejection_reason: idVerInfo.rejectionReason,
        id_submitted_at: idVerInfo.submittedAt,
        id_reviewed_at: idVerInfo.reviewedAt,
        terms_accepted: termsInfo.accepted,
        terms_accepted_version: termsInfo.acceptedVersion,
        terms_accepted_at: termsInfo.acceptedAt,
        privacy_accepted_version: termsInfo.acceptedPrivacyVersion,
        required_terms_version: termsInfo.requiredVersion,
        terms_effective_date: termsInfo.effectiveDate,
        map_settings: mapSettings
    };
}

// 3. Verify OTP Code
app.post('/api/auth/verify-otp', async (req, res) => {
    try {
        const { target, code, type } = req.body;
        if (!target || !code || !type) {
            return res.status(400).json({ error: "OTP validation fields incomplete." });
        }

        const isAuthOtp = (type === 'register' || type === 'login');
        let user = null;
        if (useMySQL) {
            if (isAuthOtp) {
                const [rows] = await pool.query(
                    "SELECT * FROM users WHERE (email = ? OR phone = ?) AND otp_code = ? AND otp_type IN ('register', 'login')",
                    [target, target, code]
                );
                if (rows.length > 0) user = rows[0];
            } else {
                const [rows] = await pool.query(
                    "SELECT * FROM users WHERE (email = ? OR phone = ?) AND otp_code = ? AND otp_type = ?",
                    [target, target, code, type]
                );
                if (rows.length > 0) user = rows[0];
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            user = db.users.find(u =>
                (u.email === target || u.phone === target) &&
                u.otp_code === code &&
                (isAuthOtp ? (u.otp_type === 'register' || u.otp_type === 'login') : u.otp_type === type)
            );
        }

        if (!user) {
            return res.status(400).json({ error: "Invalid or incorrect OTP verification code." });
        }

        if (Date.now() > user.otp_expires) {
            return res.status(400).json({ error: "OTP code has expired. Please request a new one." });
        }

        // OTP Validated! Update user state
        let resetToken = null;
        if (useMySQL) {
            if (type === 'forgot') {
                resetToken = crypto.randomBytes(32).toString('hex');
                const expires = Date.now() + 15 * 60 * 1000; // 15 mins validity
                await pool.query("UPDATE users SET otp_code = ?, otp_expires = ?, otp_type = 'reset_token' WHERE id = ?", [resetToken, expires, user.id]);
            } else {
                await pool.query("UPDATE users SET active = 1, otp_code = NULL, otp_expires = NULL, otp_type = NULL WHERE id = ?", [user.id]);
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = db.users.find(x => x.id === user.id);
            if (u) {
                if (type === 'forgot') {
                    resetToken = crypto.randomBytes(32).toString('hex');
                    u.otp_code = resetToken;
                    u.otp_expires = Date.now() + 15 * 60 * 1000;
                    u.otp_type = 'reset_token';
                } else {
                    u.active = 1;
                    u.otp_code = null;
                    u.otp_expires = null;
                    u.otp_type = null;
                }
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }

        if (type !== 'forgot') {
            user.active = 1;
        }

        // Return a mock authentication session token
        res.json({
            success: true,
            user: await formatUserObject(user),
            token: `alerto-session-${user.id}-${Date.now()}`,
            reset_token: resetToken
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Session Validation Endpoint
app.post('/api/auth/validate', async (req, res) => {
    try {
        const { token } = req.body;
        if (!token || !token.startsWith('alerto-session-')) {
            return res.status(401).json({ valid: false, error: "Invalid token format." });
        }

        const parts = token.split('-');
        if (parts.length < 4) {
            return res.status(401).json({ valid: false, error: "Malformed token." });
        }
        
        const userId = parseInt(parts[2], 10);
        const parsedTs = parseInt(parts[3], 10);
        if (isNaN(userId) || userId <= 0 || isNaN(parsedTs) || parsedTs <= 0) {
            return res.status(401).json({ valid: false, error: "Malformed token." });
        }

        const isSessionToken = parsedTs >= 1000000000000;
        const user = await resolveOrRestoreSessionUser(userId, req, isSessionToken);

        // Active state check might be 1 (int) or true (boolean)
        if (!user || !user.active) {
            return res.status(401).json({ valid: false, error: "User is inactive or not found." });
        }

        res.json({
            valid: true,
            user: await formatUserObject(user)
        });
    } catch (e) {
        res.status(500).json({ valid: false, error: e.message });
    }
});

// --- Terms and Conditions Agreement Endpoints ---
const handleGetTermsStatus = async (req, res) => {
    try {
        const requestedUserId = req.query.userId || req.query.user_id;
        if (requestedUserId !== undefined && String(requestedUserId) !== String(req.authUser.id)) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: Cannot access another user's agreement record."
            });
        }

        const status = await getUserTermsAcceptance(req.authUser.id);
        return res.json({
            success: true,
            ...status
        });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
};

const handlePostTermsAccept = async (req, res) => {
    try {
        const bodyUserId = req.body.userId !== undefined ? req.body.userId : req.body.user_id;
        if (bodyUserId !== undefined && String(bodyUserId) !== String(req.authUser.id)) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: Cannot submit or modify another user's agreement record."
            });
        }

        const { accepted, status, termsVersion, version, privacyVersion, privacyNoticeAcknowledged } = req.body;
        const isAccepted = accepted === true || status === 'accepted';
        if (!isAccepted) {
            return res.status(400).json({
                success: false,
                error: "Explicit acceptance of the Terms and Conditions is required."
            });
        }

        if (privacyNoticeAcknowledged === false) {
            return res.status(400).json({
                success: false,
                error: "Acknowledgment of the Privacy Notice is required."
            });
        }

        const config = getCurrentTermsConfig();
        const submittedVersion = termsVersion || version || config.requiredVersion;
        if (submittedVersion !== config.requiredVersion) {
            return res.status(400).json({
                success: false,
                error: "Agreement version mismatch. Please review and accept the current Terms and Conditions.",
                requiredVersion: config.requiredVersion
            });
        }

        const result = await recordUserTermsAcceptance(
            req.authUser.id,
            config.requiredVersion,
            privacyVersion || config.privacyVersion,
            req
        );

        return res.json({
            success: true,
            ...result
        });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
};

app.get('/api/user/terms-status', authenticateMobileUser, handleGetTermsStatus);
app.get('/api/terms/status', authenticateMobileUser, handleGetTermsStatus);
app.post('/api/user/terms-accept', authenticateMobileUser, handlePostTermsAccept);
app.post('/api/terms/accept', authenticateMobileUser, handlePostTermsAccept);

// --- ID Verification Endpoints & Backend Access Control ---
const processingIdSubmissions = new Set();

async function resolveRequestCitizenId(req, explicitUserId) {
    const authHeader = (req && req.headers && req.headers['authorization']) || '';
    const token = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : ((req && req.headers && req.headers['x-auth-token']) || '').toString().trim();

    if (token && token.startsWith('alerto-session-')) {
        const parts = token.split('-');
        if (parts.length >= 4) {
            const parsedId = parseInt(parts[2], 10);
            if (!isNaN(parsedId) && parsedId > 0) {
                return parsedId;
            }
        }
    }
    if (explicitUserId !== undefined && explicitUserId !== null && explicitUserId !== '') {
        const parsed = parseInt(String(explicitUserId), 10);
        if (!isNaN(parsed) && parsed > 0) {
            return parsed;
        }
    }
    return null;
}

async function checkCitizenIdVerificationAccess(req, explicitUserId) {
    const userId = await resolveRequestCitizenId(req, explicitUserId);
    if (!userId) return { allowed: true };

    let user = null;
    if (useMySQL && pool) {
        const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [userId]);
        if (rows.length > 0) user = rows[0];
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        user = (db.users || []).find(u => Number(u.id) === Number(userId)) || null;
    }

    if (!user) return { allowed: true };
    if (user.type && user.type !== 'citizen') return { allowed: true };

    const idVerInfo = await getUserIdVerification(user);
    if (idVerInfo.status !== 'Approved') {
        return {
            allowed: false,
            status: idVerInfo.status,
            rejectionReason: idVerInfo.rejectionReason,
            error: "ID verification approval is required before accessing the emergency dashboard and features."
        };
    }
    return { allowed: true };
}

const handleGetIdVerificationStatus = async (req, res) => {
    try {
        const requestedUserId = req.query.userId || req.query.user_id;
        if (requestedUserId !== undefined && String(requestedUserId) !== String(req.authUser.id)) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: You can only access your own verification status."
            });
        }

        const idVerInfo = await getUserIdVerification(req.authUser);
        const formattedUser = await formatUserObject(req.authUser);
        return res.json({
            success: true,
            userId: idVerInfo.userId,
            status: idVerInfo.status,
            idVerified: idVerInfo.idVerified,
            idType: idVerInfo.idType,
            rejectionReason: idVerInfo.rejectionReason,
            submittedAt: idVerInfo.submittedAt,
            submittedAtIso: idVerInfo.submittedAtIso,
            reviewedAt: idVerInfo.reviewedAt,
            validIdTypes: VALID_ID_TYPES,
            user: formattedUser
        });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
};

const handleSubmitIdVerification = (req, res) => {
    const userId = Number(req.authUser.id);
    if (processingIdSubmissions.has(userId)) {
        return res.status(409).json({
            success: false,
            error: "An ID verification request is already being processed. Please wait."
        });
    }
    processingIdSubmissions.add(userId);

    const uploadFields = uploadIdVerification.fields([
        { name: 'front_image', maxCount: 1 },
        { name: 'frontImage', maxCount: 1 },
        { name: 'back_image', maxCount: 1 },
        { name: 'backImage', maxCount: 1 }
    ]);

    uploadFields(req, res, async (err) => {
        const cleanupUploadedFiles = () => {
            if (!req.files) return;
            Object.values(req.files).forEach(fileArr => {
                (fileArr || []).forEach(f => safeUnlinkPrivateFile(f.path));
            });
        };

        try {
            if (err) {
                cleanupUploadedFiles();
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({
                        success: false,
                        error: "File size exceeds the 5 MB maximum limit. Please upload PNG or JPG images up to 5 MB."
                    });
                }
                return res.status(400).json({
                    success: false,
                    error: err.message || "Invalid file upload."
                });
            }

            const bodyUserId = req.body.userId !== undefined ? req.body.userId : req.body.user_id;
            if (bodyUserId !== undefined && String(bodyUserId) !== String(userId)) {
                cleanupUploadedFiles();
                return res.status(403).json({
                    success: false,
                    error: "Forbidden: You can only submit ID verification for your own account."
                });
            }

            // Check current verification status to prevent duplicate submissions while Pending or already Approved
            const currentInfo = await getUserIdVerification(req.authUser);
            if (currentInfo.status === 'Pending') {
                cleanupUploadedFiles();
                return res.status(409).json({
                    success: false,
                    error: "Your ID verification has already been submitted and is currently Pending review.",
                    status: 'Pending'
                });
            }
            if (currentInfo.status === 'Approved') {
                cleanupUploadedFiles();
                return res.status(400).json({
                    success: false,
                    error: "Your ID verification has already been approved.",
                    status: 'Approved'
                });
            }

            const idType = (req.body.idType || req.body.id_type || '').toString().trim();
            if (!idType || !VALID_ID_TYPES.includes(idType)) {
                cleanupUploadedFiles();
                return res.status(400).json({
                    success: false,
                    error: "Please select a valid ID Type.",
                    validIdTypes: VALID_ID_TYPES
                });
            }

            const frontFile = (req.files && (req.files['front_image']?.[0] || req.files['frontImage']?.[0])) || null;
            const backFile = (req.files && (req.files['back_image']?.[0] || req.files['backImage']?.[0])) || null;

            if (!frontFile || !backFile) {
                cleanupUploadedFiles();
                return res.status(400).json({
                    success: false,
                    error: "Both ID front side and ID back side images are required."
                });
            }

            const frontValidation = validateIdImageBuffer(frontFile.path, frontFile.originalname);
            if (!frontValidation.valid) {
                cleanupUploadedFiles();
                return res.status(400).json({
                    success: false,
                    error: `ID Front Side: ${frontValidation.error}`
                });
            }

            const backValidation = validateIdImageBuffer(backFile.path, backFile.originalname);
            if (!backValidation.valid) {
                cleanupUploadedFiles();
                return res.status(400).json({
                    success: false,
                    error: `ID Back Side: ${backValidation.error}`
                });
            }

            const nowMs = Date.now();
            const nowIso = new Date(nowMs).toISOString();
            const frontUrl = `/api/id-verification/image/${frontFile.filename}`;
            const backUrl = `/api/id-verification/image/${backFile.filename}`;

            if (useMySQL && pool) {
                await ensureIdVerificationTable();

                // Clean up previous private files if resubmitting after rejection
                const [existingRows] = await pool.query("SELECT * FROM id_verifications WHERE user_id = ? LIMIT 1", [userId]);
                if (existingRows.length > 0) {
                    const prev = existingRows[0];
                    for (const oldUrl of [prev.front_image_path, prev.back_image_path]) {
                        if (oldUrl) {
                            const oldName = oldUrl.split('/').pop();
                            safeUnlinkPrivateFile(path.join(PRIVATE_ID_UPLOAD_DIR, oldName));
                            try { await pool.query("DELETE FROM private_id_files WHERE filename = ?", [oldName]); } catch (e) {}
                        }
                    }
                }

                const frontBuffer = fs.readFileSync(frontFile.path);
                const backBuffer = fs.readFileSync(backFile.path);
                await pool.query(
                    "INSERT INTO private_id_files (filename, user_id, mime_type, data, created_at) VALUES (?, ?, ?, ?, ?)",
                    [frontFile.filename, userId, frontValidation.mimeType, frontBuffer, nowMs]
                );
                await pool.query(
                    "INSERT INTO private_id_files (filename, user_id, mime_type, data, created_at) VALUES (?, ?, ?, ?, ?)",
                    [backFile.filename, userId, backValidation.mimeType, backBuffer, nowMs]
                );

                await pool.query(
                    `INSERT INTO id_verifications
                     (user_id, id_type, front_image_path, back_image_path, front_mime_type, back_mime_type, front_file_size, back_file_size, status, rejection_reason, submitted_at, submitted_at_iso, reviewed_at, reviewed_by, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', NULL, ?, ?, NULL, NULL, ?)
                     ON DUPLICATE KEY UPDATE
                        id_type = VALUES(id_type),
                        front_image_path = VALUES(front_image_path),
                        back_image_path = VALUES(back_image_path),
                        front_mime_type = VALUES(front_mime_type),
                        back_mime_type = VALUES(back_mime_type),
                        front_file_size = VALUES(front_file_size),
                        back_file_size = VALUES(back_file_size),
                        status = 'Pending',
                        rejection_reason = NULL,
                        submitted_at = VALUES(submitted_at),
                        submitted_at_iso = VALUES(submitted_at_iso),
                        reviewed_at = NULL,
                        reviewed_by = NULL,
                        updated_at = VALUES(updated_at)`,
                    [
                        userId,
                        idType,
                        frontUrl,
                        backUrl,
                        frontValidation.mimeType,
                        backValidation.mimeType,
                        frontValidation.size,
                        backValidation.size,
                        nowMs,
                        nowIso,
                        nowMs
                    ]
                );

                await pool.query(
                    "UPDATE users SET id_verification_status = 'Pending', id_verified = 0, updated_at = ? WHERE id = ?",
                    [nowMs, userId]
                );
                await logActivity(userId, `Submitted ID Verification (${idType})`, req);
            } else {
                const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                if (!db.id_verifications) db.id_verifications = [];
                const existingIdx = db.id_verifications.findIndex(r => Number(r.user_id) === Number(userId));
                if (existingIdx > -1) {
                    const prev = db.id_verifications[existingIdx];
                    for (const oldUrl of [prev.front_image_path, prev.back_image_path]) {
                        if (oldUrl) {
                            const oldName = oldUrl.split('/').pop();
                            safeUnlinkPrivateFile(path.join(PRIVATE_ID_UPLOAD_DIR, oldName));
                        }
                    }
                    db.id_verifications[existingIdx] = {
                        ...prev,
                        id_type: idType,
                        front_image_path: frontUrl,
                        back_image_path: backUrl,
                        front_mime_type: frontValidation.mimeType,
                        back_mime_type: backValidation.mimeType,
                        front_file_size: frontValidation.size,
                        back_file_size: backValidation.size,
                        status: 'Pending',
                        rejection_reason: null,
                        submitted_at: nowMs,
                        submitted_at_iso: nowIso,
                        reviewed_at: null,
                        reviewed_by: null,
                        updated_at: nowMs
                    };
                } else {
                    db.id_verifications.push({
                        id: db.id_verifications.length + 1,
                        user_id: userId,
                        id_type: idType,
                        front_image_path: frontUrl,
                        back_image_path: backUrl,
                        front_mime_type: frontValidation.mimeType,
                        back_mime_type: backValidation.mimeType,
                        front_file_size: frontValidation.size,
                        back_file_size: backValidation.size,
                        status: 'Pending',
                        rejection_reason: null,
                        submitted_at: nowMs,
                        submitted_at_iso: nowIso,
                        reviewed_at: null,
                        reviewed_by: null,
                        updated_at: nowMs
                    });
                }

                const u = (db.users || []).find(x => Number(x.id) === Number(userId));
                if (u) {
                    u.id_verification_status = 'Pending';
                    u.id_verified = 0;
                    u.updated_at = nowMs;
                }
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }

            req.authUser.id_verification_status = 'Pending';
            req.authUser.id_verified = 0;
            const formattedUser = await formatUserObject(req.authUser);

            io.emit('id-verification-updated', {
                userId,
                status: 'Pending',
                idVerified: false,
                idType,
                rejectionReason: null,
                submittedAt: nowMs
            });

            return res.json({
                success: true,
                title: "ID Verification Submitted",
                message: "Your ID has been submitted successfully and is awaiting verification. You will be notified when your verification status changes.",
                status: "Pending",
                idVerified: false,
                idType,
                submittedAt: nowMs,
                submittedAtIso: nowIso,
                verification: {
                    userId,
                    idType,
                    status: "Pending",
                    idVerified: false,
                    rejectionReason: null,
                    submittedAt: nowMs,
                    submittedAtIso: nowIso,
                    reviewedAt: null
                },
                user: formattedUser
            });
        } catch (e) {
            cleanupUploadedFiles();
            return res.status(500).json({ success: false, error: e.message });
        } finally {
            processingIdSubmissions.delete(userId);
        }
    });
};

app.get('/api/id-verification/status', authenticateMobileUser, handleGetIdVerificationStatus);
app.get('/api/user/id-verification', authenticateMobileUser, handleGetIdVerificationStatus);
app.post('/api/id-verification/submit', authenticateMobileUser, handleSubmitIdVerification);
app.post('/api/user/id-verification', authenticateMobileUser, handleSubmitIdVerification);

// Protected Dashboard Access Check Endpoint
app.get('/api/dashboard/access', authenticateMobileUser, async (req, res) => {
    try {
        const access = await checkCitizenIdVerificationAccess(req, req.authUser.id);
        if (!access.allowed) {
            return res.status(403).json({
                success: false,
                allowed: false,
                status: access.status,
                rejectionReason: access.rejectionReason,
                error: access.error
            });
        }
        return res.json({
            success: true,
            allowed: true,
            status: 'Approved',
            user: await formatUserObject(req.authUser)
        });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

// Authenticated & Authorized Private ID Image Serving Endpoint
app.get('/api/id-verification/image/:filename', async (req, res) => {
    try {
        const filename = path.basename(req.params.filename || '');
        if (!filename || !filename.startsWith('id-doc-')) {
            return res.status(400).json({ success: false, error: "Invalid image reference." });
        }

        const authHeader = req.headers['authorization'] || '';
        const token = authHeader.startsWith('Bearer ')
            ? authHeader.slice(7).trim()
            : (req.headers['x-auth-token'] || req.query.token || '').toString().trim();

        if (!token) {
            return res.status(401).json({ success: false, error: "Authentication required to access ID verification images." });
        }

        let isAuthorizedAdmin = false;
        let callerUserId = null;

        if (token.startsWith('alerto-session-')) {
            const parts = token.split('-');
            if (parts.length < 4) {
                return res.status(401).json({ success: false, error: "Invalid session token." });
            }
            callerUserId = parseInt(parts[2], 10);
            if (isNaN(callerUserId) || callerUserId <= 0) {
                return res.status(401).json({ success: false, error: "Invalid session token." });
            }
        } else {
            const jwt = require('jsonwebtoken');
            const { JWT_SECRET } = require('./middleware/auth.js');
            try {
                const decoded = jwt.verify(token, JWT_SECRET);
                const adminRoles = ['mdrrmo_admin', 'bfp_admin', 'pnp_admin', 'barangay_admin', 'authority'];
                if (decoded && adminRoles.includes(decoded.type)) {
                    isAuthorizedAdmin = true;
                } else if (decoded && decoded.id) {
                    callerUserId = Number(decoded.id);
                }
            } catch (e) {
                return res.status(401).json({ success: false, error: "Invalid or expired token." });
            }
        }

        const expectedPath = `/api/id-verification/image/${filename}`;
        let ownerUserId = null;

        if (useMySQL && pool) {
            await ensureIdVerificationTable();
            const [rows] = await pool.query(
                "SELECT user_id FROM id_verifications WHERE front_image_path = ? OR back_image_path = ? LIMIT 1",
                [expectedPath, expectedPath]
            );
            if (rows.length > 0) ownerUserId = Number(rows[0].user_id);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const rec = (db.id_verifications || []).find(
                r => r.front_image_path === expectedPath || r.back_image_path === expectedPath
            );
            if (rec) ownerUserId = Number(rec.user_id);
        }

        if (!ownerUserId) {
            return res.status(404).json({ success: false, error: "ID verification image not found." });
        }

        if (!isAuthorizedAdmin && Number(callerUserId) !== Number(ownerUserId)) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: You do not have permission to view this ID verification image."
            });
        }

        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');

        if (useMySQL && pool) {
            const [fileRows] = await pool.query(
                "SELECT mime_type, data FROM private_id_files WHERE filename = ? LIMIT 1",
                [filename]
            );
            if (fileRows.length > 0) {
                res.setHeader('Content-Type', fileRows[0].mime_type || 'image/png');
                return res.send(fileRows[0].data);
            }
        }

        const localFilePath = path.join(PRIVATE_ID_UPLOAD_DIR, filename);
        if (!fs.existsSync(localFilePath)) {
            return res.status(404).json({ success: false, error: "ID verification image file not found." });
        }
        const ext = path.extname(filename).toLowerCase();
        res.setHeader('Content-Type', ext === '.png' ? 'image/png' : 'image/jpeg');
        return res.sendFile(localFilePath);
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

// Authorized Administrator ID Verification Review Endpoints
const ADMIN_ROLES = ['mdrrmo_admin', 'bfp_admin', 'pnp_admin', 'barangay_admin', 'authority'];

app.get('/api/admin/id-verifications', verifyAdmin(ADMIN_ROLES), async (req, res) => {
    try {
        const statusFilter = req.query.status ? normalizeVerificationStatus(req.query.status, false) : null;
        if (useMySQL && pool) {
            await ensureIdVerificationTable();
            let query = `
                SELECT v.*, u.name as user_name, u.email as user_email, u.phone as user_phone, u.barangay as user_barangay
                FROM id_verifications v
                LEFT JOIN users u ON v.user_id = u.id
            `;
            const params = [];
            if (statusFilter) {
                query += " WHERE v.status = ?";
                params.push(statusFilter);
            }
            query += " ORDER BY v.submitted_at DESC";
            const [rows] = await pool.query(query, params);
            return res.json({ success: true, verifications: rows });
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            let list = (db.id_verifications || []).map(v => {
                const u = (db.users || []).find(usr => Number(usr.id) === Number(v.user_id));
                return {
                    ...v,
                    user_name: u ? u.name : 'Unknown',
                    user_email: u ? u.email : null,
                    user_phone: u ? u.phone : null,
                    user_barangay: u ? u.barangay : null
                };
            });
            if (statusFilter) {
                list = list.filter(v => normalizeVerificationStatus(v.status, false) === statusFilter);
            }
            list.sort((a, b) => Number(b.submitted_at || 0) - Number(a.submitted_at || 0));
            return res.json({ success: true, verifications: list });
        }
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

const handleAdminReviewIdVerification = async (req, res, forcedStatus = null) => {
    try {
        const targetUserId = parseInt(req.params.userId, 10);
        if (isNaN(targetUserId) || targetUserId <= 0) {
            return res.status(400).json({ success: false, error: "Valid userId parameter is required." });
        }

        const rawStatus = forcedStatus || req.body.status || req.body.action;
        if (!rawStatus) {
            return res.status(400).json({ success: false, error: "Verification status ('Approved' or 'Rejected') is required." });
        }

        const lower = String(rawStatus).trim().toLowerCase();
        let nextStatus = null;
        if (lower === 'approved' || lower === 'approve') {
            nextStatus = 'Approved';
        } else if (lower === 'rejected' || lower === 'reject') {
            nextStatus = 'Rejected';
        } else {
            return res.status(400).json({ success: false, error: "Status must be 'Approved' or 'Rejected'." });
        }

        const rejectionReason = nextStatus === 'Rejected'
            ? ((req.body.rejectionReason || req.body.rejection_reason || req.body.reason || '').toString().trim() || "Submitted ID did not pass verification review.")
            : null;
        const nowMs = Date.now();
        const adminId = req.admin && req.admin.id ? Number(req.admin.id) : 1;

        let targetUser = null;
        if (useMySQL && pool) {
            await ensureIdVerificationTable();
            const [uRows] = await pool.query("SELECT * FROM users WHERE id = ?", [targetUserId]);
            if (uRows.length === 0) {
                return res.status(404).json({ success: false, error: "User account not found." });
            }
            targetUser = uRows[0];

            const [vRows] = await pool.query("SELECT * FROM id_verifications WHERE user_id = ? LIMIT 1", [targetUserId]);
            if (vRows.length === 0) {
                return res.status(404).json({ success: false, error: "No ID verification submission found for this user." });
            }

            await pool.query(
                "UPDATE id_verifications SET status = ?, rejection_reason = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ? WHERE user_id = ?",
                [nextStatus, rejectionReason, nowMs, adminId, nowMs, targetUserId]
            );
            await pool.query(
                "UPDATE users SET id_verification_status = ?, id_verified = ?, updated_at = ? WHERE id = ?",
                [nextStatus, nextStatus === 'Approved' ? 1 : 0, nowMs, targetUserId]
            );
            targetUser.id_verification_status = nextStatus;
            targetUser.id_verified = nextStatus === 'Approved' ? 1 : 0;
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            targetUser = (db.users || []).find(u => Number(u.id) === Number(targetUserId));
            if (!targetUser) {
                return res.status(404).json({ success: false, error: "User account not found." });
            }
            if (!db.id_verifications) db.id_verifications = [];
            const rec = db.id_verifications.find(r => Number(r.user_id) === Number(targetUserId));
            if (!rec) {
                return res.status(404).json({ success: false, error: "No ID verification submission found for this user." });
            }

            rec.status = nextStatus;
            rec.rejection_reason = rejectionReason;
            rec.reviewed_at = nowMs;
            rec.reviewed_by = adminId;
            rec.updated_at = nowMs;

            targetUser.id_verification_status = nextStatus;
            targetUser.id_verified = nextStatus === 'Approved' ? 1 : 0;
            targetUser.updated_at = nowMs;
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        const formattedUser = await formatUserObject(targetUser);
        const updatedVerInfo = await getUserIdVerification(targetUser);

        io.emit('id-verification-updated', {
            userId: targetUserId,
            status: nextStatus,
            idVerified: nextStatus === 'Approved',
            idType: updatedVerInfo.idType,
            rejectionReason,
            reviewedAt: nowMs,
            user: formattedUser
        });
        io.emit('profile-updated', formattedUser);

        return res.json({
            success: true,
            status: nextStatus,
            idVerified: nextStatus === 'Approved',
            rejectionReason,
            verification: updatedVerInfo,
            user: formattedUser
        });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
};

app.post('/api/admin/id-verifications/:userId/review', verifyAdmin(ADMIN_ROLES), (req, res) => handleAdminReviewIdVerification(req, res));
app.put('/api/admin/id-verifications/:userId', verifyAdmin(ADMIN_ROLES), (req, res) => handleAdminReviewIdVerification(req, res));
app.post('/api/admin/id-verifications/:userId/approve', verifyAdmin(ADMIN_ROLES), (req, res) => handleAdminReviewIdVerification(req, res, 'Approved'));
app.post('/api/admin/id-verifications/:userId/reject', verifyAdmin(ADMIN_ROLES), (req, res) => handleAdminReviewIdVerification(req, res, 'Rejected'));

// ==========================================
// MDRRMO PERSISTENT WEATHER STATUS CONTROL
// ==========================================

const WEATHER_CONFIG = {
    NORMAL: {
        status: 'NORMAL',
        title: 'NORMAL WEATHER',
        message: 'Current weather conditions are normal. Continue monitoring official announcements.',
        color: 'white',
        level: 'normal',
        icon: 'fa-sun'
    },
    WARNING: {
        status: 'WARNING',
        title: 'WEATHER WARNING',
        message: 'Weather warning is currently in effect in Pozorrubio. Please stay alert and take necessary precautions.',
        color: 'blue',
        level: 'warning',
        icon: 'fa-cloud-bolt'
    },
    EXTREME: {
        status: 'EXTREME',
        title: 'EXTREME WEATHER WARNING',
        message: 'Extreme weather warning is currently in effect in Pozorrubio. Stay safe and follow official instructions from the MDRRMO.',
        color: 'red',
        level: 'extreme',
        icon: 'fa-triangle-exclamation'
    }
};

function normalizeWeatherStatus(raw) {
    if (!raw) return 'NORMAL';
    const s = String(raw).trim().toUpperCase();
    if (s === 'NORMAL' || s === 'WHITE') return 'NORMAL';
    if (s === 'WARNING' || s === 'WEATHER WARNING' || s === 'BLUE') return 'WARNING';
    if (s === 'EXTREME' || s === 'EXTREME WEATHER WARNING' || s === 'RED') return 'EXTREME';
    return null;
}

async function ensureWeatherStatusTable() {
    if (useMySQL && pool) {
        try {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS weather_status (
                    id INT PRIMARY KEY DEFAULT 1,
                    status VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
                    title VARCHAR(100) NOT NULL DEFAULT 'NORMAL WEATHER',
                    message TEXT NOT NULL,
                    color VARCHAR(20) NOT NULL DEFAULT 'white',
                    updated_by INT NULL,
                    updated_by_name VARCHAR(150) NULL,
                    updated_at BIGINT NOT NULL,
                    updated_at_iso VARCHAR(40) NOT NULL
                );
            `);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS weather_status_logs (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    status VARCHAR(20) NOT NULL,
                    previous_status VARCHAR(20) NULL,
                    updated_by INT NULL,
                    updated_by_name VARCHAR(150) NULL,
                    ip_address VARCHAR(100) NULL,
                    user_agent TEXT NULL,
                    created_at BIGINT NOT NULL,
                    created_at_iso VARCHAR(40) NOT NULL,
                    INDEX idx_created_at (created_at)
                );
            `);
            const [rows] = await pool.query("SELECT id FROM weather_status WHERE id = 1 LIMIT 1");
            if (rows.length === 0) {
                const now = Date.now();
                const config = WEATHER_CONFIG.NORMAL;
                await pool.query(
                    "INSERT INTO weather_status (id, status, title, message, color, updated_by, updated_by_name, updated_at, updated_at_iso) VALUES (1, ?, ?, ?, ?, 1, 'MDRRMO Command Center', ?, ?)",
                    [config.status, config.title, config.message, config.color, now, new Date(now).toISOString()]
                );
            }
        } catch (e) {
            console.error("Error in ensureWeatherStatusTable (MySQL):", e.message);
        }
    } else {
        try {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            let modified = false;
            if (!db.weather_status || !db.weather_status.status) {
                const now = Date.now();
                const config = WEATHER_CONFIG.NORMAL;
                db.weather_status = {
                    id: 1,
                    status: config.status,
                    title: config.title,
                    message: config.message,
                    color: config.color,
                    updated_by: 1,
                    updated_by_name: "MDRRMO Command Center",
                    updated_at: now,
                    updated_at_iso: new Date(now).toISOString()
                };
                modified = true;
            }
            if (!Array.isArray(db.weather_status_logs)) {
                db.weather_status_logs = [];
                modified = true;
            }
            if (modified) {
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        } catch (e) {
            console.error("Error in ensureWeatherStatusTable (JSON DB):", e.message);
        }
    }
}

async function getCurrentWeatherStatus() {
    await ensureWeatherStatusTable();
    if (useMySQL && pool) {
        try {
            const [rows] = await pool.query("SELECT * FROM weather_status WHERE id = 1 LIMIT 1");
            if (rows.length > 0) {
                const r = rows[0];
                const cfg = WEATHER_CONFIG[r.status] || WEATHER_CONFIG.NORMAL;
                return {
                    id: 1,
                    status: r.status,
                    title: r.title || cfg.title,
                    message: r.message || cfg.message,
                    color: r.color || cfg.color,
                    level: cfg.level,
                    icon: cfg.icon,
                    updated_by: r.updated_by,
                    updated_by_name: r.updated_by_name || 'MDRRMO Command Center',
                    updated_at: Number(r.updated_at),
                    updated_at_iso: r.updated_at_iso || new Date(Number(r.updated_at)).toISOString()
                };
            }
        } catch (e) {
            console.error("Error reading weather_status from MySQL:", e.message);
        }
    } else {
        try {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (db.weather_status) {
                const r = db.weather_status;
                const cfg = WEATHER_CONFIG[r.status] || WEATHER_CONFIG.NORMAL;
                return {
                    ...r,
                    title: r.title || cfg.title,
                    message: r.message || cfg.message,
                    color: r.color || cfg.color,
                    level: cfg.level,
                    icon: cfg.icon
                };
            }
        } catch (e) {
            console.error("Error reading weather_status from JSON DB:", e.message);
        }
    }
    const now = Date.now();
    return {
        id: 1,
        ...WEATHER_CONFIG.NORMAL,
        updated_by: 1,
        updated_by_name: 'MDRRMO Command Center',
        updated_at: now,
        updated_at_iso: new Date(now).toISOString()
    };
}

async function setWeatherStatus(newStatusRaw, adminUser, req = null) {
    const normalized = normalizeWeatherStatus(newStatusRaw);
    if (!normalized || !WEATHER_CONFIG[normalized]) {
        throw new Error("Invalid weather status. Allowed values: 'NORMAL', 'WARNING', 'EXTREME'.");
    }

    await ensureWeatherStatusTable();
    const current = await getCurrentWeatherStatus();
    const prevStatus = current ? current.status : 'NORMAL';
    const config = WEATHER_CONFIG[normalized];
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const adminId = adminUser ? adminUser.id : 1;
    const adminName = adminUser ? (adminUser.name || `Admin #${adminUser.id}`) : 'MDRRMO Administrator';
    const ipAddress = req ? (req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '') : null;
    const userAgent = req ? (req.headers['user-agent'] || '') : null;

    const updatedData = {
        id: 1,
        status: config.status,
        title: config.title,
        message: config.message,
        color: config.color,
        level: config.level,
        icon: config.icon,
        updated_by: adminId,
        updated_by_name: adminName,
        updated_at: now,
        updated_at_iso: nowIso
    };

    if (useMySQL && pool) {
        await pool.query(
            `INSERT INTO weather_status (id, status, title, message, color, updated_by, updated_by_name, updated_at, updated_at_iso)
             VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                status = VALUES(status),
                title = VALUES(title),
                message = VALUES(message),
                color = VALUES(color),
                updated_by = VALUES(updated_by),
                updated_by_name = VALUES(updated_by_name),
                updated_at = VALUES(updated_at),
                updated_at_iso = VALUES(updated_at_iso)`,
            [config.status, config.title, config.message, config.color, adminId, adminName, now, nowIso]
        );

        await pool.query(
            "INSERT INTO weather_status_logs (status, previous_status, updated_by, updated_by_name, ip_address, user_agent, created_at, created_at_iso) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [config.status, prevStatus, adminId, adminName, ipAddress, userAgent, now, nowIso]
        );
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        db.weather_status = updatedData;
        if (!Array.isArray(db.weather_status_logs)) db.weather_status_logs = [];
        db.weather_status_logs.unshift({
            id: db.weather_status_logs.length + 1,
            status: config.status,
            previous_status: prevStatus,
            updated_by: adminId,
            updated_by_name: adminName,
            ip_address: ipAddress,
            user_agent: userAgent,
            created_at: now,
            created_at_iso: nowIso
        });
        fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
    }

    // Broadcast globally in real-time to ALL connected clients (Mobile, Web, Admin)
    io.emit('weather-status-updated', updatedData);

    return updatedData;
}

// 1. GET Current Weather Status (Public, for all clients)
app.get('/api/weather-status', async (req, res) => {
    try {
        const weather = await getCurrentWeatherStatus();
        return res.json({ success: true, weather });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

// 2. POST Update Weather Status (Protected - MDRRMO Admin & Authority Only)
app.post('/api/admin/weather-status', verifyAdmin(['mdrrmo_admin', 'authority']), async (req, res) => {
    try {
        const { status } = req.body;
        if (!status) {
            return res.status(400).json({ success: false, error: "Weather status is required ('NORMAL', 'WARNING', 'EXTREME')." });
        }
        const updated = await setWeatherStatus(status, req.admin, req);
        return res.json({
            success: true,
            message: `Weather status successfully updated to ${updated.title}.`,
            weather: updated
        });
    } catch (e) {
        return res.status(400).json({ success: false, error: e.message });
    }
});

// 3. GET Weather Status Audit History (Protected - Admin Roles)
app.get('/api/admin/weather-status/history', verifyAdmin(ADMIN_ROLES), async (req, res) => {
    try {
        await ensureWeatherStatusTable();
        if (useMySQL && pool) {
            const [rows] = await pool.query("SELECT * FROM weather_status_logs ORDER BY created_at DESC LIMIT 50");
            return res.json({ success: true, history: rows });
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const logs = (db.weather_status_logs || []).slice(0, 50);
            return res.json({ success: true, history: logs });
        }
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

// 4. Resend OTP Code
app.post('/api/auth/resend-otp', async (req, res) => {
    try {
        const { target, type } = req.body;
        if (!target || !type) {
            return res.status(400).json({ error: "Required fields missing." });
        }

        let user = null;
        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM users WHERE email = ? OR phone = ?", [target, target]);
            if (rows.length > 0) user = rows[0];
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            user = db.users.find(u => u.email === target || u.phone === target);
        }

        if (!user) {
            return res.status(400).json({ error: "Account details not found." });
        }

        const otpCode = generateOTP();
        const otpExpires = Date.now() + 5 * 60 * 1000;

        if (useMySQL) {
            await pool.query(
                "UPDATE users SET otp_code = ?, otp_expires = ?, otp_type = ? WHERE id = ?",
                [otpCode, otpExpires, type, user.id]
            );
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = db.users.find(x => x.id === user.id);
            if (u) {
                u.otp_code = otpCode;
                u.otp_expires = otpExpires;
                u.otp_type = type;
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }

        const targetDesc = user.email && target.includes('@') ? `Email to ${user.email}` : `SMS to ${user.phone}`;
        await sendOTP(target.includes('@') ? user.email : user.phone, otpCode, `RESENT OTP (${type}) for ${user.name}`, targetDesc);

        res.json({ success: true, otpDevVal: otpCode });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 5. Forgot Password Trigger
app.post('/api/auth/forgot-password', async (req, res) => {
    try {
        const { target } = req.body;
        if (!target) {
            return res.status(400).json({ error: "Please enter your email or mobile number." });
        }

        let user = null;
        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM users WHERE email = ? OR phone = ?", [target, target]);
            if (rows.length > 0) user = rows[0];
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            user = db.users.find(u => u.email === target || u.phone === target);
        }

        if (!user) {
            return res.status(400).json({ error: "No account registered under this email/phone number." });
        }

        const otpCode = generateOTP();
        const otpExpires = Date.now() + 5 * 60 * 1000;

        if (useMySQL) {
            await pool.query(
                "UPDATE users SET otp_code = ?, otp_expires = ?, otp_type = 'forgot' WHERE id = ?",
                [otpCode, otpExpires, user.id]
            );
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = db.users.find(x => x.id === user.id);
            if (u) {
                u.otp_code = otpCode;
                u.otp_expires = otpExpires;
                u.otp_type = 'forgot';
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }

        const targetDesc = user.email && target.includes('@') ? `Email to ${user.email}` : `SMS to ${user.phone}`;
        await sendOTP(target.includes('@') ? user.email : user.phone, otpCode, `FORGOT PASSWORD OTP for ${user.name}`, targetDesc);

        res.json({ success: true, otpDevVal: otpCode });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 6. Reset Password via Secure Token
app.post('/api/auth/reset-password', async (req, res) => {
    try {
        const { target, token, password } = req.body;
        if (!target || !token || !password) {
            return res.status(400).json({ error: "All required fields must be completed." });
        }

        // Validate new password complexity
        const pRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{8,}$/;
        if (!pRegex.test(password)) {
            return res.status(400).json({ error: "Password does not meet complexity requirements." });
        }

        let user = null;
        if (useMySQL) {
            const [rows] = await pool.query(
                "SELECT * FROM users WHERE (email = ? OR phone = ?) AND otp_code = ? AND otp_type = 'reset_token'",
                [target, target, token]
            );
            if (rows.length > 0) user = rows[0];
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            user = db.users.find(u => (u.email === target || u.phone === target) && u.otp_code === token && u.otp_type === 'reset_token');
        }

        if (!user) {
            return res.status(400).json({ error: "Invalid or expired reset session. Please restart the password recovery process." });
        }

        if (Date.now() > user.otp_expires) {
            return res.status(400).json({ error: "Reset session has expired. Please restart the password recovery process." });
        }

        const hashedPassword = bcrypt.hashSync(password, 10);

        if (useMySQL) {
            await pool.query(
                "UPDATE users SET password = ?, otp_code = NULL, otp_expires = NULL, otp_type = NULL, active = 1 WHERE id = ?",
                [hashedPassword, user.id]
            );
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = db.users.find(x => x.id === user.id);
            if (u) {
                u.password = hashedPassword;
                u.otp_code = null;
                u.otp_expires = null;
                u.otp_type = null;
                u.active = 1;
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }

        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

async function logActivity(userId, action, req) {
    if (!useMySQL || !userId) return;
    try {
        const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
        const device = req.headers['user-agent'] || 'Unknown Device';
        const d = new Date();
        const dateStr = d.toISOString().split('T')[0];
        const timeStr = d.toTimeString().split(' ')[0];
        const ts = Date.now();
        await pool.query("INSERT INTO activity_logs (user_id, action, date, time, ip_address, device, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [userId, action, dateStr, timeStr, ip, device, ts]);
    } catch(e) {
        console.error("Activity log error:", e);
    }
}
// --- Profile & Settings Routes ---
app.post('/api/user/profile', async (req, res) => {
    try {
        const { id, name, email, phone, profile_image, first_name, middle_name, last_name, suffix, birthdate, gender, address } = req.body;
        if (!id) return res.status(400).json({ error: "User ID required" });
        let updatedUser = null;
        if (useMySQL) {
            // Check email/phone uniqueness
            if (email || phone) {
                let checkQuery = "SELECT id FROM users WHERE (email = ? OR phone = ?) AND id != ?";
                const [existing] = await pool.query(checkQuery, [email || '', phone || '', id]);
                if (existing.length > 0) {
                    return res.status(400).json({ error: "Email or Phone Number is already in use by another account." });
                }
            }
            await pool.query("UPDATE users SET name = ?, email = ?, phone = ?, profile_image = ?, first_name = ?, middle_name = ?, last_name = ?, suffix = ?, birthdate = ?, gender = ?, address = ?, updated_at = ? WHERE id = ?", 
                [name, email, phone, profile_image, first_name, middle_name, last_name, suffix, birthdate, gender, address, Date.now(), id]);
            await logActivity(id, "Updated profile", req);
            const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [id]);
            updatedUser = rows[0];
            if (updatedUser) delete updatedUser.password;
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = db.users.find(x => x.id == id);
            if(u) {
                if (email || phone) {
                    const existing = db.users.find(x => (x.email === email || x.phone === phone) && x.id != id);
                    if (existing) {
                        return res.status(400).json({ error: "Email or Phone Number is already in use by another account." });
                    }
                }
                u.name = name; u.email = email; u.phone = phone; u.profile_image = profile_image;
                u.first_name = first_name; u.middle_name = middle_name; u.last_name = last_name;
                u.suffix = suffix; u.birthdate = birthdate; u.gender = gender; u.address = address;
                u.updated_at = Date.now();
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
                updatedUser = { ...u };
                delete updatedUser.password;
            }
        }
        
        const formattedUser = (await formatUserObject(updatedUser)) || { id };
        io.emit('profile-updated', formattedUser);
        
        res.json({ success: true, user: formattedUser });
    } catch(e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/user/passcode', async (req, res) => {
    try {
        const { id, currentPasscode, newPasscode } = req.body;
        if (!id || !newPasscode) return res.status(400).json({ error: "Missing required fields" });
        
        let user;
        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [id]);
            user = rows[0];
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            user = db.users.find(x => x.id == id);
        }

        if (!user) return res.status(404).json({ error: "User not found" });

        const hasValidPasscode = user.passcode && typeof user.passcode === 'string' && user.passcode !== "null" && user.passcode !== "undefined" && user.passcode.trim() !== "";
        
        if (hasValidPasscode) {
             if (!currentPasscode) return res.status(400).json({ error: "Current passcode is required." });
             const isMatch = bcrypt.compareSync(currentPasscode, user.passcode);
             if (!isMatch) return res.status(400).json({ error: "Current passcode is incorrect." });
        }

        const hashedPasscode = bcrypt.hashSync(newPasscode, 10);

        if (useMySQL) {
            await pool.query("UPDATE users SET passcode = ? WHERE id = ?", [hashedPasscode, id]);
            await logActivity(id, "Changed passcode", req);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = db.users.find(x => x.id == id);
            if(u) { u.passcode = hashedPasscode; fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4)); }
        }
        io.emit('profile-updated', { id });
        res.json({ success: true });
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/user/passcode/verify', async (req, res) => {
    try {
        const { id, passcode } = req.body;
        if (!id || !passcode) return res.status(400).json({ error: "Missing required fields" });
        
        let user;
        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [id]);
            user = rows[0];
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            user = db.users.find(x => x.id == id);
        }

        if (!user) return res.status(404).json({ error: "User not found" });
        if (!user.passcode) return res.status(400).json({ error: "No passcode set for user." });

        const isMatch = bcrypt.compareSync(passcode, user.passcode);
        if (isMatch) {
            res.json({ success: true });
        } else {
            res.status(400).json({ success: false, error: "Incorrect passcode." });
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/feedback', (req, res) => {
    uploadFeedbackMedia.single('feedback_image')(req, res, async (err) => {
        if (err) return res.status(400).json({ success: false, message: err.message });
        try {
            const { user_id, subject, category, message } = req.body;
            let media_path = req.body.media_path || '';
            if (req.file) {
                media_path = '/uploads/feedbacks/' + req.file.filename;
            }
            
            const ts = Date.now();
            if (useMySQL) {
                await pool.query("INSERT INTO feedbacks (user_id, subject, category, message, media_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [user_id, subject, category, message, media_path, ts, ts]);
                await logActivity(user_id, "Submitted feedback", req);
            } else {
                const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                if (!db.feedbacks) db.feedbacks = [];
                db.feedbacks.push({ id: ts, user_id, subject, category, message, media_path, created_at: ts, updated_at: ts, status: 'New' });
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
                await logActivity(user_id, "Submitted feedback", req);
            }
            res.json({ success: true });
        } catch(e) { res.status(500).json({ error: e.message }); }
    });
});

app.post('/api/user/map-settings', async (req, res) => {
    try {
        const { user_id, map_type, live_location, gps_enabled, show_traffic, show_disaster_zones, show_evacuation_centers, show_barangay_boundaries, navigation_preference, notification_radius, emergency_alert_radius, auto_refresh, dark_mode } = req.body;
        const ts = Date.now();
        if (useMySQL) {
            await pool.query("INSERT INTO map_settings (user_id, map_type, live_location, gps_enabled, show_traffic, show_disaster_zones, show_evacuation_centers, show_barangay_boundaries, navigation_preference, notification_radius, emergency_alert_radius, auto_refresh, dark_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE map_type=VALUES(map_type), live_location=VALUES(live_location), gps_enabled=VALUES(gps_enabled), show_traffic=VALUES(show_traffic), show_disaster_zones=VALUES(show_disaster_zones), show_evacuation_centers=VALUES(show_evacuation_centers), show_barangay_boundaries=VALUES(show_barangay_boundaries), navigation_preference=VALUES(navigation_preference), notification_radius=VALUES(notification_radius), emergency_alert_radius=VALUES(emergency_alert_radius), auto_refresh=VALUES(auto_refresh), dark_mode=VALUES(dark_mode), updated_at=VALUES(updated_at)", 
                [user_id, map_type, live_location, gps_enabled, show_traffic, show_disaster_zones, show_evacuation_centers, show_barangay_boundaries, navigation_preference || 'Fastest Route', notification_radius || 500, emergency_alert_radius || 1000, auto_refresh !== undefined ? auto_refresh : 1, dark_mode !== undefined ? dark_mode : 0, ts, ts]);
            await logActivity(user_id, "Updated map settings", req);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const user = db.users.find(u => u.id == user_id);
            if (user) {
                user.map_settings = { map_type, live_location, gps_enabled, show_traffic, show_disaster_zones, show_evacuation_centers, show_barangay_boundaries, navigation_preference: navigation_preference || 'Fastest Route', notification_radius: notification_radius || 500, emergency_alert_radius: emergency_alert_radius || 1000, auto_refresh: auto_refresh !== undefined ? auto_refresh : 1, dark_mode: dark_mode !== undefined ? dark_mode : 0, updated_at: ts };
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
            await logActivity(user_id, "Updated map settings", req);
        }
        res.json({ success: true });
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/user/map-settings/:id', async (req, res) => {
    try {
        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM map_settings WHERE user_id = ?", [req.params.id]);
            if(rows.length > 0) return res.json(rows[0]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const user = db.users.find(u => u.id == req.params.id);
            if (user && user.map_settings) return res.json(user.map_settings);
        }
        res.json({});
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/user/profile-picture', (req, res) => {
    uploadProfile.single('profile_image')(req, res, async (err) => {
        if (err) return res.status(400).json({ success: false, message: err.message });
        
        try {
            const { id } = req.body;
            if (!id || !req.file) return res.status(400).json({ success: false, message: "Missing ID or Image" });
        
        let relativePath = '/uploads/profiles/' + req.file.filename;

        // Helper to delete old image locally (for JSON fallback)
        const deleteOldImage = (oldPath) => {
            if (oldPath && oldPath.startsWith('/uploads/profiles/')) {
                const fullPath = path.join(__dirname, 'public', oldPath);
                if (fs.existsSync(fullPath)) {
                    try { fs.unlinkSync(fullPath); } catch (e) {}
                }
            }
        };

        if (useMySQL) {
            // Read file into buffer and save to persistent database storage
            const fileBuffer = fs.readFileSync(req.file.path);
            await pool.query(
                "INSERT INTO file_storage (filename, mime_type, data, created_at) VALUES (?, ?, ?, ?)",
                [req.file.filename, req.file.mimetype, fileBuffer, Date.now()]
            );
            relativePath = '/api/files/' + req.file.filename;

            // Get old image and delete if exists
            const [oldRows] = await pool.query("SELECT profile_image FROM users WHERE id = ?", [id]);
            if (oldRows.length > 0 && oldRows[0].profile_image) {
                const oldUrl = oldRows[0].profile_image;
                if (oldUrl.startsWith('/api/files/')) {
                    const oldFilename = oldUrl.split('/').pop();
                    await pool.query("DELETE FROM file_storage WHERE filename = ?", [oldFilename]);
                } else {
                    deleteOldImage(oldUrl); // legacy cleanup
                }
            }

            await pool.query("UPDATE users SET profile_image = ?, updated_at = ? WHERE id = ?", [relativePath, Date.now(), id]);
            await logActivity(id, "Updated profile picture", req);
            
            const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [id]);
            const formattedUser = await formatUserObject(rows[0]);
            io.emit('profile-updated', formattedUser || { id });
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = db.users.find(x => x.id == id);
            if (u) {
                deleteOldImage(u.profile_image);
                u.profile_image = relativePath;
                u.updated_at = Date.now();
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
                await logActivity(id, "Updated profile picture", req);
                const formattedUser = await formatUserObject(u);
                io.emit('profile-updated', formattedUser);
            }
        }
        res.json({ success: true, imageUrl: relativePath }); // Keep url in response just in case, but use imageUrl
    } catch(e) { res.status(500).json({ success: false, message: e.message }); }
    });
});

app.get('/api/files/:filename', async (req, res) => {
    try {
        if (!useMySQL) {
            return res.status(404).send("File storage only available on MySQL");
        }
        const [rows] = await pool.query("SELECT mime_type, data FROM file_storage WHERE filename = ?", [req.params.filename]);
        if (rows.length === 0) {
            return res.status(404).send("Not found");
        }
        const fileRecord = rows[0];
        res.setHeader('Content-Type', fileRecord.mime_type);
        // Add caching headers so mobile app doesn't refetch on every build
        res.setHeader('Cache-Control', 'public, max-age=31536000'); 
        res.send(fileRecord.data);
    } catch (e) {
        console.error("File serve error:", e);
        res.status(500).send("Error serving file");
    }
});

app.get('/api/user/activity-logs', async (req, res) => {
    try {
        if (useMySQL) {
            const [rows] = await pool.query("SELECT a.*, u.name as user_name, u.email FROM activity_logs a LEFT JOIN users u ON a.user_id = u.id ORDER BY a.created_at DESC");
            res.json(rows);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const logs = (db.activityLogs || []).map(log => {
                const u = db.users.find(x => x.id == log.userId);
                return { ...log, user_name: u ? u.name : 'Unknown', email: u ? u.email : '' };
            }).sort((a,b) => b.id - a.id);
            res.json(logs);
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/user/history/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ error: "User ID required" });
        const access = await checkCitizenIdVerificationAccess(req, id);
        if (!access.allowed) {
            return res.status(403).json({
                success: false,
                status: access.status,
                error: access.error
            });
        }
        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM incidents WHERE reporterId = ? OR reporterPhone = ? ORDER BY createdAt DESC", [id, id]);
            
            // Attach chronological events for each incident
            for (let inc of rows) {
                const [events] = await pool.query("SELECT * FROM incident_events WHERE incident_id = ? ORDER BY timestamp ASC", [inc.id]);
                inc.events = events;
            }
            
            res.json(rows);
        } else {
            const dbState = await getDBState();
            const userIncidents = dbState.incidents.filter(i => i.reporterId == id || i.reporterPhone == id).sort((a,b) => b.createdAt - a.createdAt);
            
            // For JSON, attach chronological events if they exist
            if (dbState.incident_events) {
                for (let inc of userIncidents) {
                    inc.events = dbState.incident_events.filter(e => e.incident_id === inc.id).sort((a,b) => a.timestamp - b.timestamp);
                }
            }
            
            res.json(userIncidents);
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/feedbacks', async (req, res) => {
    try {
        if (useMySQL) {
            const [rows] = await pool.query("SELECT f.*, u.name as user_name, u.email FROM feedbacks f LEFT JOIN users u ON f.user_id = u.id ORDER BY f.created_at DESC");
            res.json(rows);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const fbs = (db.feedbacks || []).map(fb => {
                const u = db.users.find(x => x.id == fb.user_id);
                return { ...fb, user_name: u ? u.name : 'Unknown', email: u ? u.email : '' };
            }).sort((a,b) => b.id - a.id);
            res.json(fbs);
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/feedbacks/:id/status', async (req, res) => {
    try {
        if (!useMySQL) return res.json({ success: true });
        const { status } = req.body;
        await pool.query("UPDATE feedbacks SET status = ?, updated_at = ? WHERE id = ?", [status, Date.now(), req.params.id]);
        res.json({ success: true });
    } catch(e) { res.status(500).json({ error: e.message }); }
});

// ==========================================
// ADMIN DASHBOARD & RESPONDER MANAGEMENT API
// ==========================================

app.post('/api/auth/admin-login', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) return res.status(400).json({ error: "Username and password required." });

        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM users WHERE email = ? AND type IN ('mdrrmo_admin', 'bfp_admin', 'pnp_admin', 'barangay_admin')", [username]);
            if (rows.length === 0) return res.status(401).json({ error: "Invalid credentials." });
            const user = rows[0];
            const isMatch = bcrypt.compareSync(password, user.password);
            if (!isMatch) return res.status(401).json({ error: "Invalid credentials." });
            
            // Bypass OTP for admin panel
            const token = generateToken(user);
            res.json({ success: true, token, user: { id: user.id, name: user.name, type: user.type, active: user.active, barangay: user.barangay } });
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const user = db.users.find(u => u.email === username && ['mdrrmo_admin', 'bfp_admin', 'pnp_admin', 'barangay_admin', 'authority'].includes(u.type));
            if (!user) return res.status(401).json({ error: "Invalid credentials." });
            const isMatch = bcrypt.compareSync(password, user.password);
            if (!isMatch) return res.status(401).json({ error: "Invalid credentials." });
            
            const token = generateToken(user);
            res.json({ success: true, token, user: { id: user.id, name: user.name, type: user.type, active: user.active, barangay: user.barangay } });
        }
    } catch(e) {
        res.status(500).json({ error: e.message });
    }
});

// ==========================================
// IOT PUSH BUTTON SYSTEM API
// ==========================================

app.post('/api/iot/town-alert', async (req, res) => {
    try {
        const { type } = req.body; // 'white', 'blue', 'red'
        if (!['white', 'blue', 'red'].includes(type)) return res.status(400).json({error: "Invalid alert type"});
        
        let message = '';
        if (type === 'white') message = 'Normal Weather';
        if (type === 'blue') message = 'Alert: Prepare for weather disturbance.';
        if (type === 'red') message = 'EXTREME WARNING: Seek higher ground immediately!';
        
        // Broadcast town-wide alert
        const broadcast = {
            id: 'IOT-ALERT-' + Date.now(),
            level: type,
            message: message,
            timestamp: Date.now()
        };
        
        if (useMySQL) {
            await pool.query("INSERT INTO broadcasts (title, message, created_at) VALUES (?, ?, ?)", ["TOWN ALERT", message, Date.now()]);
        }
        
        io.emit('push-broadcast', broadcast);
        res.json({ success: true, alert: broadcast });
    } catch(e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/iot/barangay-assist', async (req, res) => {
    try {
        const { barangay, lat, lng } = req.body;
        if (!barangay) return res.status(400).json({error: "Barangay identifier required"});

        // Create incident for MDRRMO
        const incidentId = await generateUniqueTicketNumber();
        const report = {
            id: incidentId,
            category: 'other',
            details: `Emergency Assistance Requested by Barangay ${barangay}`,
            lat: lat || 16.1114,
            lng: lng || 120.5482,
            reporter: `Barangay ${barangay} Admin`,
            reporterPhone: 'IOT-BUTTON',
            createdAt: Date.now(),
            networkReceivedAt: Date.now(),
            barangay: barangay,
            status: 'pending',
            assigned_agency: 'MDRRMO'
        };

        await addIncident(report);
        
        // Broadcast to Dashboard
        io.emit('new-incident-alert', report);

        // Also broadcast a localized warning to residents of that barangay
        io.emit('barangay-local-alert', { barangay: barangay, message: "Emergency assistance requested in your barangay." });

        res.json({ success: true, incidentId: incidentId });
    } catch(e) {
        res.status(500).json({ error: e.message });
    }
});


app.post('/api/responders', async (req, res) => {
    try {
        const { id, name, type, lat, lng, status, icon } = req.body;
        if (useMySQL) {
            await pool.query("INSERT INTO responders (id, name, type, lat, lng, base_lat, base_lng, status, icon) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, name, type, lat, lng, lat, lng, status, icon]);
            const dbState = await getDBState();
            io.emit('init-state', dbState); // Broadcast update
            res.json({ success: true });
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            db.responders.push({ id, name, type, lat, lng, base_lat: lat, base_lng: lng, status, icon });
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            io.emit('init-state', db);
            res.json({ success: true });
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/responders/:id', async (req, res) => {
    try {
        const { name, type, lat, lng, status, icon } = req.body;
        if (useMySQL) {
            await pool.query("UPDATE responders SET name=?, type=?, lat=?, lng=?, base_lat=?, base_lng=?, status=?, icon=? WHERE id=?", [name, type, lat, lng, lat, lng, status, icon, req.params.id]);
            const dbState = await getDBState();
            io.emit('init-state', dbState);
            res.json({ success: true });
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const r = db.responders.find(res => res.id === req.params.id);
            if (r) {
                r.name = name; r.type = type; r.lat = lat; r.lng = lng; r.base_lat = lat; r.base_lng = lng; r.status = status; r.icon = icon;
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
                io.emit('init-state', db);
                res.json({ success: true });
            } else {
                res.status(404).json({ error: "Responder not found" });
            }
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/responders/:id', async (req, res) => {
    try {
        if (useMySQL) {
            await pool.query("DELETE FROM responders WHERE id=?", [req.params.id]);
            const dbState = await getDBState();
            io.emit('init-state', dbState);
            res.json({ success: true });
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

// ============================================================================
// BARANGAY RESCUE VEHICLE MANAGEMENT API (CRUD + RBAC + ASSIGNMENT HISTORY)
// ============================================================================

const VALID_VEHICLE_STATUSES = ['Available', 'On Duty', 'Under Maintenance', 'Unavailable'];

function normalizeVehicleStatus(raw) {
    if (!raw) return 'Available';
    const s = String(raw).trim().toLowerCase();
    if (s === 'available') return 'Available';
    if (s === 'on duty' || s === 'onduty' || s === 'assigned' || s === 'dispatched' || s === 'busy') return 'On Duty';
    if (s === 'under maintenance' || s === 'maintenance') return 'Under Maintenance';
    if (s === 'unavailable' || s === 'out of service') return 'Unavailable';
    return 'Available';
}

function normalizeVehicleRecord(v) {
    if (!v) return null;
    const plate = v.plate_number || v.number || '';
    const brgy = normalizeBarangayName(v.barangay || v.agency) || v.barangay || v.agency || 'Pozorrubio';
    return {
        ...v,
        id: Number(v.id),
        name: v.name || 'Rescue Vehicle',
        type: v.type || 'Rescue Vehicle',
        plate_number: plate,
        number: plate,
        barangay: brgy,
        agency: brgy,
        capacity: v.capacity || '',
        photo_url: v.photo_url || null,
        status: normalizeVehicleStatus(v.status),
        description: v.description || '',
        current_incident_id: v.current_incident_id || null,
        is_active: v.is_active === undefined ? 1 : Number(v.is_active)
    };
}

async function recordVehicleAssignmentEvent({ vehicle_id, vehicle_name, plate_number, barangay, incident_id, action, previous_status, new_status, assigned_by, remarks }) {
    const ts = Date.now();
    if (useMySQL && pool) {
        if (action === 'Returned') {
            await pool.query(
                "UPDATE rescue_vehicle_assignments SET returned_at = ? WHERE vehicle_id = ? AND returned_at IS NULL",
                [ts, vehicle_id]
            );
        }
        const [ins] = await pool.query(
            `INSERT INTO rescue_vehicle_assignments
             (vehicle_id, vehicle_name, plate_number, barangay, incident_id, action, previous_status, new_status, assigned_by, remarks, assigned_at, returned_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                vehicle_id,
                vehicle_name || 'Rescue Vehicle',
                plate_number || '',
                barangay || 'Pozorrubio',
                incident_id || null,
                action,
                previous_status || null,
                new_status,
                assigned_by || 'Authorized Official',
                remarks || null,
                ts,
                action === 'Returned' ? ts : null
            ]
        );
        return {
            id: ins.insertId,
            vehicle_id,
            vehicle_name,
            plate_number,
            barangay,
            incident_id: incident_id || null,
            action,
            previous_status: previous_status || null,
            new_status,
            assigned_by: assigned_by || 'Authorized Official',
            remarks: remarks || null,
            assigned_at: ts,
            returned_at: action === 'Returned' ? ts : null
        };
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        if (!db.rescue_vehicle_assignments) db.rescue_vehicle_assignments = [];
        if (action === 'Returned') {
            db.rescue_vehicle_assignments.forEach(a => {
                if (Number(a.vehicle_id) === Number(vehicle_id) && !a.returned_at) {
                    a.returned_at = ts;
                }
            });
        }
        const rec = {
            id: Date.now() + Math.floor(Math.random() * 1000),
            vehicle_id: Number(vehicle_id),
            vehicle_name: vehicle_name || 'Rescue Vehicle',
            plate_number: plate_number || '',
            barangay: barangay || 'Pozorrubio',
            incident_id: incident_id || null,
            action,
            previous_status: previous_status || null,
            new_status,
            assigned_by: assigned_by || 'Authorized Official',
            remarks: remarks || null,
            assigned_at: ts,
            returned_at: action === 'Returned' ? ts : null
        };
        db.rescue_vehicle_assignments.unshift(rec);
        fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        return rec;
    }
}

async function handleGetRescueVehicles(req, res) {
    try {
        const state = await getDBState();
        let vehicles = (state.rescue_vehicles || []).map(normalizeVehicleRecord).filter(Boolean);
        let history = state.rescue_vehicle_assignments || [];

        // Check if caller passed an admin token to enforce Barangay scoping
        let caller = null;
        const authHeader = (req.headers && req.headers['authorization']) || '';
        if (authHeader.startsWith('Bearer ')) {
            try {
                const token = authHeader.slice(7).trim();
                const { JWT_SECRET } = require('./middleware/auth.js');
                caller = require('jsonwebtoken').verify(token, JWT_SECRET);
            } catch (e) {}
        }

        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();

        if (caller && caller.type === 'barangay_admin') {
            const callerBrgy = normKey(caller.barangay);
            if (req.query.barangay && normKey(req.query.barangay) !== callerBrgy) {
                return res.status(403).json({ success: false, error: "Access denied: Barangay Admins can only view vehicles assigned to their own barangay." });
            }
            vehicles = vehicles.filter(v => normKey(v.barangay) === callerBrgy);
            history = history.filter(h => normKey(h.barangay) === callerBrgy);
        } else if (req.query.barangay && req.query.barangay !== 'all') {
            const filterBrgy = normKey(req.query.barangay);
            vehicles = vehicles.filter(v => normKey(v.barangay) === filterBrgy);
            history = history.filter(h => normKey(h.barangay) === filterBrgy);
        }

        if (req.query.type && req.query.type !== 'all') {
            const filterType = String(req.query.type).trim().toLowerCase();
            vehicles = vehicles.filter(v => String(v.type || '').trim().toLowerCase() === filterType);
        }
        if (req.query.status && req.query.status !== 'all') {
            const filterStatus = normalizeVehicleStatus(req.query.status).toLowerCase();
            vehicles = vehicles.filter(v => String(v.status || '').toLowerCase() === filterStatus);
        }
        if (req.query.search) {
            const q = String(req.query.search).trim().toLowerCase();
            vehicles = vehicles.filter(v =>
                String(v.name || '').toLowerCase().includes(q) ||
                String(v.plate_number || '').toLowerCase().includes(q) ||
                String(v.barangay || '').toLowerCase().includes(q)
            );
        }

        const summary = {
            total: vehicles.length,
            available: vehicles.filter(v => v.status === 'Available').length,
            on_duty: vehicles.filter(v => v.status === 'On Duty').length,
            under_maintenance: vehicles.filter(v => v.status === 'Under Maintenance').length,
            unavailable: vehicles.filter(v => v.status === 'Unavailable').length
        };

        res.json({
            success: true,
            vehicles,
            summary,
            history
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
}

app.get('/api/rescue-vehicles', handleGetRescueVehicles);
app.get('/api/rescue_vehicles', handleGetRescueVehicles);

app.get('/api/rescue-vehicles/history', verifyAdmin(['barangay_admin', 'mdrrmo_admin', 'bfp_admin', 'pnp_admin']), async (req, res) => {
    try {
        const state = await getDBState();
        let history = state.rescue_vehicle_assignments || [];
        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();

        if (req.admin.type === 'barangay_admin') {
            const myBrgy = normKey(req.admin.barangay);
            history = history.filter(h => normKey(h.barangay) === myBrgy);
        } else if (req.query.barangay && req.query.barangay !== 'all') {
            const filterBrgy = normKey(req.query.barangay);
            history = history.filter(h => normKey(h.barangay) === filterBrgy);
        }

        res.json({ success: true, history });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

async function handleCreateRescueVehicle(req, res) {
    try {
        const {
            name,
            type,
            plate_number,
            number,
            photo_url,
            barangay,
            agency,
            capacity,
            status,
            description,
            driver,
            fuel_status,
            lat,
            lng
        } = req.body;

        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        const requestedBrgy = barangay || agency;

        let assignedBarangay = null;
        if (req.admin && req.admin.type === 'barangay_admin') {
            if (requestedBrgy && normKey(requestedBrgy) !== normKey(req.admin.barangay)) {
                return res.status(403).json({
                    success: false,
                    error: `Access denied: Barangay ${req.admin.barangay} Admin cannot register vehicles for Barangay ${requestedBrgy}.`
                });
            }
            assignedBarangay = normalizeBarangayName(req.admin.barangay) || req.admin.barangay;
        } else {
            assignedBarangay = normalizeBarangayName(requestedBrgy) || requestedBrgy || 'Pozorrubio';
        }

        const cleanName = (name || '').trim();
        const cleanType = (type || 'Rescue Vehicle').trim();
        const cleanPlate = (plate_number || number || '').trim().toUpperCase();
        const cleanStatus = normalizeVehicleStatus(status);
        const cleanCapacity = (capacity !== undefined && capacity !== null) ? String(capacity).trim() : '';
        const cleanDesc = (description !== undefined && description !== null) ? String(description).trim() : '';
        const actorName = (req.admin && req.admin.name) || `Barangay ${assignedBarangay} Admin`;
        const ts = Date.now();

        if (!cleanName || !cleanType || !cleanPlate) {
            return res.status(400).json({
                success: false,
                error: "Vehicle Name, Vehicle Type, and Plate Number are required."
            });
        }

        let createdVehicle = null;
        if (useMySQL && pool) {
            const [result] = await pool.query(
                `INSERT INTO rescue_vehicles
                 (name, number, plate_number, type, agency, barangay, capacity, photo_url, description, driver, status, fuel_status, is_active, created_by, created_at, updated_at, lat, lng)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
                [
                    cleanName,
                    cleanPlate,
                    cleanPlate,
                    cleanType,
                    assignedBarangay,
                    assignedBarangay,
                    cleanCapacity || null,
                    photo_url || null,
                    cleanDesc || null,
                    driver || null,
                    cleanStatus,
                    fuel_status || null,
                    actorName,
                    ts,
                    ts,
                    lat || null,
                    lng || null
                ]
            );
            const [rows] = await pool.query("SELECT * FROM rescue_vehicles WHERE id = ?", [result.insertId]);
            createdVehicle = normalizeVehicleRecord(rows[0]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!db.rescue_vehicles) db.rescue_vehicles = [];
            const nextId = db.rescue_vehicles.reduce((max, v) => Math.max(max, Number(v.id) || 0), 0) + 1;
            const rawRec = {
                id: nextId,
                name: cleanName,
                number: cleanPlate,
                plate_number: cleanPlate,
                type: cleanType,
                agency: assignedBarangay,
                barangay: assignedBarangay,
                capacity: cleanCapacity || '',
                photo_url: photo_url || null,
                description: cleanDesc || '',
                driver: driver || null,
                status: cleanStatus,
                fuel_status: fuel_status || null,
                current_incident_id: null,
                is_active: 1,
                created_by: actorName,
                created_at: ts,
                updated_at: ts,
                lat: lat || null,
                lng: lng || null
            };
            db.rescue_vehicles.unshift(rawRec);
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            createdVehicle = normalizeVehicleRecord(rawRec);
        }

        const dbState = await getDBState();
        io.emit('init-state', dbState);
        io.emit('vehicle_updated', dbState.rescue_vehicles);
        io.emit('rescue-vehicles-updated', {
            action: 'created',
            vehicle: createdVehicle,
            rescue_vehicles: dbState.rescue_vehicles,
            rescue_vehicle_assignments: dbState.rescue_vehicle_assignments
        });

        res.status(201).json({ success: true, vehicle: createdVehicle });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
}

app.post('/api/rescue-vehicles', verifyAdmin(['barangay_admin', 'mdrrmo_admin']), handleCreateRescueVehicle);
app.post('/api/rescue_vehicles', verifyAdmin(['barangay_admin', 'mdrrmo_admin']), handleCreateRescueVehicle);

async function handleUpdateRescueVehicle(req, res) {
    try {
        const vehicleId = Number(req.params.id);
        if (isNaN(vehicleId) || vehicleId <= 0) {
            return res.status(400).json({ success: false, error: "Valid vehicle ID is required." });
        }

        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        let existing = null;

        if (useMySQL && pool) {
            const [rows] = await pool.query("SELECT * FROM rescue_vehicles WHERE id = ? AND (is_active = 1 OR is_active IS NULL)", [vehicleId]);
            if (rows.length > 0) existing = normalizeVehicleRecord(rows[0]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const found = (db.rescue_vehicles || []).find(v => Number(v.id) === vehicleId && (v.is_active === undefined || v.is_active === 1));
            if (found) existing = normalizeVehicleRecord(found);
        }

        if (!existing) {
            return res.status(404).json({ success: false, error: "Rescue vehicle not found." });
        }

        // Enforce strict barangay access control for Barangay Admins
        if (req.admin && req.admin.type === 'barangay_admin') {
            if (normKey(existing.barangay) !== normKey(req.admin.barangay)) {
                return res.status(403).json({
                    success: false,
                    error: `Access denied: You cannot edit a rescue vehicle belonging to Barangay ${existing.barangay}.`
                });
            }
            if (req.body.barangay && normKey(req.body.barangay) !== normKey(req.admin.barangay)) {
                return res.status(403).json({
                    success: false,
                    error: `Access denied: Barangay ${req.admin.barangay} Admin cannot transfer vehicle ownership to Barangay ${req.body.barangay}.`
                });
            }
        }

        const nextName = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
        const nextType = req.body.type !== undefined ? String(req.body.type).trim() : existing.type;
        const nextPlate = (req.body.plate_number !== undefined || req.body.number !== undefined)
            ? String(req.body.plate_number || req.body.number || '').trim().toUpperCase()
            : existing.plate_number;
        const nextBarangay = (req.admin && req.admin.type === 'barangay_admin')
            ? existing.barangay
            : (req.body.barangay ? (normalizeBarangayName(req.body.barangay) || req.body.barangay) : existing.barangay);
        const nextCapacity = req.body.capacity !== undefined ? String(req.body.capacity || '').trim() : existing.capacity;
        const nextPhoto = req.body.photo_url !== undefined ? (req.body.photo_url || null) : existing.photo_url;
        const nextDesc = req.body.description !== undefined ? String(req.body.description || '').trim() : existing.description;
        const nextStatus = req.body.status !== undefined ? normalizeVehicleStatus(req.body.status) : existing.status;
        const nextIncidentId = nextStatus === 'Available'
            ? null
            : (req.body.current_incident_id !== undefined ? req.body.current_incident_id : existing.current_incident_id);
        const ts = Date.now();
        const actorName = (req.admin && req.admin.name) || `Barangay ${existing.barangay} Official`;

        if (!nextName || !nextType || !nextPlate) {
            return res.status(400).json({ success: false, error: "Vehicle Name, Type, and Plate Number cannot be empty." });
        }

        let updatedVehicle = null;
        if (useMySQL && pool) {
            await pool.query(
                `UPDATE rescue_vehicles
                 SET name = ?, number = ?, plate_number = ?, type = ?, agency = ?, barangay = ?, capacity = ?, photo_url = ?, description = ?, status = ?, current_incident_id = ?, updated_at = ?
                 WHERE id = ?`,
                [
                    nextName,
                    nextPlate,
                    nextPlate,
                    nextType,
                    nextBarangay,
                    nextBarangay,
                    nextCapacity || null,
                    nextPhoto,
                    nextDesc || null,
                    nextStatus,
                    nextIncidentId,
                    ts,
                    vehicleId
                ]
            );
            const [rows] = await pool.query("SELECT * FROM rescue_vehicles WHERE id = ?", [vehicleId]);
            updatedVehicle = normalizeVehicleRecord(rows[0]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const v = (db.rescue_vehicles || []).find(x => Number(x.id) === vehicleId);
            if (v) {
                v.name = nextName;
                v.number = nextPlate;
                v.plate_number = nextPlate;
                v.type = nextType;
                v.agency = nextBarangay;
                v.barangay = nextBarangay;
                v.capacity = nextCapacity;
                v.photo_url = nextPhoto;
                v.description = nextDesc;
                v.status = nextStatus;
                v.current_incident_id = nextIncidentId;
                v.updated_at = ts;
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
                updatedVehicle = normalizeVehicleRecord(v);
            }
        }

        if (existing.status !== nextStatus) {
            const actionType = (existing.status === 'On Duty' && nextStatus === 'Available')
                ? 'Returned'
                : (nextStatus === 'On Duty' ? 'Assigned' : 'Status Updated');
            await recordVehicleAssignmentEvent({
                vehicle_id: vehicleId,
                vehicle_name: nextName,
                plate_number: nextPlate,
                barangay: nextBarangay,
                incident_id: nextIncidentId || existing.current_incident_id,
                action: actionType,
                previous_status: existing.status,
                new_status: nextStatus,
                assigned_by: actorName,
                remarks: req.body.remarks || `Vehicle status updated from ${existing.status} to ${nextStatus}`
            });
        }

        const dbState = await getDBState();
        io.emit('init-state', dbState);
        io.emit('vehicle_updated', dbState.rescue_vehicles);
        io.emit('rescue-vehicles-updated', {
            action: 'updated',
            vehicle: updatedVehicle,
            rescue_vehicles: dbState.rescue_vehicles,
            rescue_vehicle_assignments: dbState.rescue_vehicle_assignments
        });

        res.json({ success: true, vehicle: updatedVehicle });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
}

app.put('/api/rescue-vehicles/:id', verifyAdmin(['barangay_admin', 'mdrrmo_admin']), handleUpdateRescueVehicle);
app.put('/api/rescue_vehicles/:id', verifyAdmin(['barangay_admin', 'mdrrmo_admin']), handleUpdateRescueVehicle);

async function handleDeleteRescueVehicle(req, res) {
    try {
        const vehicleId = Number(req.params.id);
        if (isNaN(vehicleId) || vehicleId <= 0) {
            return res.status(400).json({ success: false, error: "Valid vehicle ID is required." });
        }

        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        let existing = null;

        if (useMySQL && pool) {
            const [rows] = await pool.query("SELECT * FROM rescue_vehicles WHERE id = ? AND (is_active = 1 OR is_active IS NULL)", [vehicleId]);
            if (rows.length > 0) existing = normalizeVehicleRecord(rows[0]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const found = (db.rescue_vehicles || []).find(v => Number(v.id) === vehicleId && (v.is_active === undefined || v.is_active === 1));
            if (found) existing = normalizeVehicleRecord(found);
        }

        if (!existing) {
            return res.status(404).json({ success: false, error: "Rescue vehicle not found." });
        }

        // Enforce strict barangay access control for Barangay Admins
        if (req.admin && req.admin.type === 'barangay_admin') {
            if (normKey(existing.barangay) !== normKey(req.admin.barangay)) {
                return res.status(403).json({
                    success: false,
                    error: `Access denied: You cannot delete a rescue vehicle belonging to Barangay ${existing.barangay}.`
                });
            }
        }

        const ts = Date.now();
        // Soft-delete (is_active = 0) so the vehicle is removed from the active list while preserving all assignment history
        if (useMySQL && pool) {
            await pool.query("UPDATE rescue_vehicles SET is_active = 0, updated_at = ? WHERE id = ?", [ts, vehicleId]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const v = (db.rescue_vehicles || []).find(x => Number(x.id) === vehicleId);
            if (v) {
                v.is_active = 0;
                v.updated_at = ts;
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }

        const dbState = await getDBState();
        io.emit('init-state', dbState);
        io.emit('vehicle_updated', dbState.rescue_vehicles);
        io.emit('rescue-vehicles-updated', {
            action: 'deleted',
            deletedId: vehicleId,
            rescue_vehicles: dbState.rescue_vehicles,
            rescue_vehicle_assignments: dbState.rescue_vehicle_assignments
        });

        res.json({
            success: true,
            deletedId: vehicleId,
            message: "Rescue vehicle removed from active list. Assignment history has been preserved."
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
}

app.delete('/api/rescue-vehicles/:id', verifyAdmin(['barangay_admin', 'mdrrmo_admin']), handleDeleteRescueVehicle);
app.delete('/api/rescue_vehicles/:id', verifyAdmin(['barangay_admin', 'mdrrmo_admin']), handleDeleteRescueVehicle);

// Coordinate / Assign a Rescue Vehicle to an Emergency Incident (Requires Authorized Confirmation)
app.post('/api/rescue-vehicles/:id/assign', verifyAdmin(['mdrrmo_admin', 'barangay_admin']), async (req, res) => {
    try {
        const vehicleId = Number(req.params.id);
        const { incident_id, confirmed, remarks } = req.body;

        if (!confirmed) {
            return res.status(400).json({
                success: false,
                error: "Authorized confirmation is required before assigning a rescue vehicle."
            });
        }

        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
        let existing = null;

        if (useMySQL && pool) {
            const [rows] = await pool.query("SELECT * FROM rescue_vehicles WHERE id = ? AND (is_active = 1 OR is_active IS NULL)", [vehicleId]);
            if (rows.length > 0) existing = normalizeVehicleRecord(rows[0]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const found = (db.rescue_vehicles || []).find(v => Number(v.id) === vehicleId && (v.is_active === undefined || v.is_active === 1));
            if (found) existing = normalizeVehicleRecord(found);
        }

        if (!existing) {
            return res.status(404).json({ success: false, error: "Rescue vehicle not found." });
        }

        if (req.admin.type === 'barangay_admin' && normKey(existing.barangay) !== normKey(req.admin.barangay)) {
            return res.status(403).json({
                success: false,
                error: `Access denied: Barangay ${req.admin.barangay} Admin cannot assign Barangay ${existing.barangay}'s vehicle.`
            });
        }

        if (existing.status !== 'Available') {
            return res.status(400).json({
                success: false,
                error: `Vehicle "${existing.name}" (${existing.plate_number}) is currently ${existing.status} and cannot be assigned.`
            });
        }

        const ts = Date.now();
        const actorName = req.admin.name || (req.admin.type === 'mdrrmo_admin' ? 'MDRRMO Command Center' : `Barangay ${req.admin.barangay} Official`);
        const vehicleLabel = `${existing.name} (${existing.plate_number}) - Brgy. ${existing.barangay}`;

        if (useMySQL && pool) {
            await pool.query(
                "UPDATE rescue_vehicles SET status = 'On Duty', current_incident_id = ?, updated_at = ? WHERE id = ?",
                [incident_id || null, ts, vehicleId]
            );
            if (incident_id) {
                await pool.query(
                    "UPDATE incidents SET assignedVehicle = ? WHERE id = ?",
                    [vehicleLabel, incident_id]
                );
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const v = (db.rescue_vehicles || []).find(x => Number(x.id) === vehicleId);
            if (v) {
                v.status = 'On Duty';
                v.current_incident_id = incident_id || null;
                v.updated_at = ts;
            }
            if (incident_id && Array.isArray(db.incidents)) {
                const inc = db.incidents.find(i => String(i.id) === String(incident_id));
                if (inc) inc.assignedVehicle = vehicleLabel;
            }
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        const assignmentEntry = await recordVehicleAssignmentEvent({
            vehicle_id: vehicleId,
            vehicle_name: existing.name,
            plate_number: existing.plate_number,
            barangay: existing.barangay,
            incident_id: incident_id || null,
            action: 'Assigned',
            previous_status: existing.status,
            new_status: 'On Duty',
            assigned_by: actorName,
            remarks: remarks || (incident_id ? `Coordinated and assigned to incident ${incident_id}` : 'Coordinated for emergency response')
        });

        const updatedVehicle = {
            ...existing,
            status: 'On Duty',
            current_incident_id: incident_id || null,
            updated_at: ts
        };

        const dbState = await getDBState();
        io.emit('init-state', dbState);
        io.emit('vehicle_updated', dbState.rescue_vehicles);
        io.emit('rescue-vehicles-updated', {
            action: 'assigned',
            vehicle: updatedVehicle,
            assignment: assignmentEntry,
            rescue_vehicles: dbState.rescue_vehicles,
            rescue_vehicle_assignments: dbState.rescue_vehicle_assignments
        });

        res.json({
            success: true,
            vehicle: updatedVehicle,
            assignment: assignmentEntry
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Return / Release an On-Duty Rescue Vehicle Back to Available (or Maintenance)
app.post('/api/rescue-vehicles/:id/return', verifyAdmin(['mdrrmo_admin', 'barangay_admin']), async (req, res) => {
    try {
        const vehicleId = Number(req.params.id);
        const targetStatus = normalizeVehicleStatus(req.body.status || 'Available');
        const remarks = req.body.remarks || 'Vehicle returned from emergency duty';
        const normKey = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();

        let existing = null;
        if (useMySQL && pool) {
            const [rows] = await pool.query("SELECT * FROM rescue_vehicles WHERE id = ? AND (is_active = 1 OR is_active IS NULL)", [vehicleId]);
            if (rows.length > 0) existing = normalizeVehicleRecord(rows[0]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const found = (db.rescue_vehicles || []).find(v => Number(v.id) === vehicleId && (v.is_active === undefined || v.is_active === 1));
            if (found) existing = normalizeVehicleRecord(found);
        }

        if (!existing) {
            return res.status(404).json({ success: false, error: "Rescue vehicle not found." });
        }

        if (req.admin.type === 'barangay_admin' && normKey(existing.barangay) !== normKey(req.admin.barangay)) {
            return res.status(403).json({
                success: false,
                error: `Access denied: Barangay ${req.admin.barangay} Admin cannot modify Barangay ${existing.barangay}'s vehicle.`
            });
        }

        const ts = Date.now();
        const actorName = req.admin.name || (req.admin.type === 'mdrrmo_admin' ? 'MDRRMO Command Center' : `Barangay ${req.admin.barangay} Official`);
        const prevIncidentId = existing.current_incident_id;

        if (useMySQL && pool) {
            await pool.query(
                "UPDATE rescue_vehicles SET status = ?, current_incident_id = NULL, updated_at = ? WHERE id = ?",
                [targetStatus, ts, vehicleId]
            );
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const v = (db.rescue_vehicles || []).find(x => Number(x.id) === vehicleId);
            if (v) {
                v.status = targetStatus;
                v.current_incident_id = null;
                v.updated_at = ts;
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }

        const returnEntry = await recordVehicleAssignmentEvent({
            vehicle_id: vehicleId,
            vehicle_name: existing.name,
            plate_number: existing.plate_number,
            barangay: existing.barangay,
            incident_id: prevIncidentId,
            action: 'Returned',
            previous_status: existing.status,
            new_status: targetStatus,
            assigned_by: actorName,
            remarks
        });

        const updatedVehicle = {
            ...existing,
            status: targetStatus,
            current_incident_id: null,
            updated_at: ts
        };

        const dbState = await getDBState();
        io.emit('init-state', dbState);
        io.emit('vehicle_updated', dbState.rescue_vehicles);
        io.emit('rescue-vehicles-updated', {
            action: 'returned',
            vehicle: updatedVehicle,
            assignment: returnEntry,
            rescue_vehicles: dbState.rescue_vehicles,
            rescue_vehicle_assignments: dbState.rescue_vehicle_assignments
        });

        res.json({
            success: true,
            vehicle: updatedVehicle,
            assignment: returnEntry
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Water Devices API
app.post('/api/water_devices', async (req, res) => {
    try {
        const { device_id, name, type, barangay, location, lat, lng, status, capacity, last_inspection, personnel, notes } = req.body;
        if (useMySQL) {
            await pool.query("INSERT INTO water_devices (device_id, name, type, barangay, location, lat, lng, status, capacity, last_inspection, personnel, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [device_id, name, type, barangay, location, lat, lng, status, capacity, last_inspection, personnel, notes]);
            const dbState = await getDBState();
            io.emit('init-state', dbState);
            io.emit('water_device_updated', dbState.water_devices);
            res.json({ success: true });
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/water_devices/:id', async (req, res) => {
    try {
        const { device_id, name, type, barangay, location, lat, lng, status, capacity, last_inspection, personnel, notes } = req.body;
        if (useMySQL) {
            await pool.query("UPDATE water_devices SET device_id=?, name=?, type=?, barangay=?, location=?, lat=?, lng=?, status=?, capacity=?, last_inspection=?, personnel=?, notes=? WHERE id=?", [device_id, name, type, barangay, location, lat, lng, status, capacity, last_inspection, personnel, notes, req.params.id]);
            const dbState = await getDBState();
            io.emit('init-state', dbState);
            io.emit('water_device_updated', dbState.water_devices);
            res.json({ success: true });
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/water_devices/:id', async (req, res) => {
    try {
        if (useMySQL) {
            await pool.query("DELETE FROM water_devices WHERE id=?", [req.params.id]);
            const dbState = await getDBState();
            io.emit('init-state', dbState);
            res.json({ success: true });
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

// Get Active Emergency for User (used to prevent duplicates)
app.get('/api/incidents/active/:userId', async (req, res) => {
    try {
        const userId = req.params.userId;
        const access = await checkCitizenIdVerificationAccess(req, userId);
        if (!access.allowed) {
            return res.status(403).json({
                success: false,
                status: access.status,
                error: access.error
            });
        }
        const activeStatuses = ['draft', 'pending', 'dispatching', 'enroute', 'onscene', 'inprogress'];
        
        if (useMySQL) {
            const placeholders = activeStatuses.map(() => '?').join(',');
            const [rows] = await pool.query(
                `SELECT * FROM incidents WHERE reporterId = ? AND status IN (${placeholders}) ORDER BY createdAt DESC LIMIT 1`,
                [userId, ...activeStatuses]
            );
            if (rows.length > 0) {
                return res.json({ success: true, active: true, incident: rows[0] });
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const active = db.incidents.find(i => 
                String(i.reporterId) === String(userId) && 
                activeStatuses.includes((i.status || '').toLowerCase())
            );
            if (active) {
                return res.json({ success: true, active: true, incident: active });
            }
        }
        
        res.json({ success: true, active: false });
    } catch (e) {
        console.error("Active check API error:", e);
        res.status(500).json({ success: false, error: "Internal server error" });
    }
});

// Draft Creation endpoint (Creates a temporary draft record or cancels existing active incident on forceNew)
app.post('/api/incidents/draft', async (req, res) => {
    try {
        const { reporterId, reporterPhone, lat, lng, reporter, createdAt, forceNew, category, details, media } = req.body;
        const access = await checkCitizenIdVerificationAccess(req, reporterId);
        if (!access.allowed) {
            return res.status(403).json({
                success: false,
                status: access.status,
                error: access.error
            });
        }
        let phone = reporterPhone;
        
        if (useMySQL && !phone && reporterId) {
            const [u] = await pool.query("SELECT phone FROM users WHERE id = ?", [reporterId]);
            if (u.length > 0 && u[0].phone) phone = u[0].phone;
        } else if (!useMySQL && !phone && reporterId) {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const u = (db.users || []).find(usr => String(usr.id) === String(reporterId));
            if (u && u.phone) phone = u.phone;
        }

        if (!phone || phone.trim() === '') {
            return res.status(400).json({ success: false, error: "Your account is missing a phone number. Please update your profile." });
        }

        const draftId = `DRAFT-${reporterId}`;
        
        if (useMySQL) {
            const conn = await pool.getConnection();
            let cancelledIncidents = [];
            let normalizedReport = null;

            try {
                await conn.beginTransaction();

                // Check if active incident exists with lock (excluding already closed, cancelled, or unsubmitted draft)
                const [existing] = await conn.query(
                    "SELECT * FROM incidents WHERE (reporterId = ? OR reporterPhone = ?) AND status NOT IN ('resolved', 'cancelled', 'closed', 'draft') FOR UPDATE",
                    [reporterId, phone]
                );

                if (existing.length > 0) {
                    if (!forceNew) {
                        await conn.rollback();
                        const inc = existing[0];
                        const [events] = await conn.query("SELECT * FROM incident_events WHERE incident_id = ? ORDER BY timestamp ASC", [inc.id]);
                        inc.events = events;
                        conn.release();
                        return res.status(409).json({ success: false, error: "Existing emergency found.", incident: inc });
                    }

                    // ForceNew: Cancel all existing active incidents (except temporary draft itself which gets replaced)
                    for (let inc of existing) {
                        if (inc.id !== draftId) {
                            await conn.query("UPDATE incidents SET status='cancelled' WHERE id=?", [inc.id]);
                            if (inc.assignedVehicle) {
                                await conn.query("UPDATE rescue_vehicles SET status='Available' WHERE id=? OR name=?", [inc.assignedVehicle, inc.assignedVehicle]);
                            }
                            if (inc.assignedUnit) {
                                await conn.query("UPDATE responders SET status='available' WHERE id=?", [inc.assignedUnit]);
                            }

                            const now = new Date();
                            const optionsDate = { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit' };
                            const optionsTime = { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true };
                            const dateStr = new Intl.DateTimeFormat('en-US', optionsDate).format(now);
                            const timeStr = new Intl.DateTimeFormat('en-US', optionsTime).format(now);
                            const timestamp = now.getTime();

                            await conn.query(
                                "INSERT INTO incident_events (incident_id, ticket_number, event_status, previous_status, new_status, actor_source, date_str, time_str, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                                [inc.id, inc.ticketCode || inc.id, 'Cancelled', inc.status, 'cancelled', 'Citizen App', dateStr, timeStr, timestamp]
                            );
                            cancelledIncidents.push(inc.id);
                        }
                    }
                }

                // Explicitly delete any old draft session data
                await conn.query("DELETE FROM incident_events WHERE incident_id = ?", [draftId]);
                await conn.query("DELETE FROM incidents WHERE id = ?", [draftId]);

                // Authoritative barangay resolution
                let barangay = normalizeBarangayName(req.body.barangay) || req.body.barangay || null;
                if (!barangay && lat && lng) {
                    const pozBgy = barangayService.findPozorrubioBarangay(Number(lat), Number(lng));
                    if (pozBgy && pozBgy.name) barangay = pozBgy.name;
                }
                if (!barangay && reporterId) {
                    const [uRows] = await conn.query("SELECT barangay, address FROM users WHERE id = ?", [reporterId]);
                    if (uRows.length > 0) barangay = normalizeBarangayName(uRows[0].barangay || uRows[0].address);
                }

                // Determine assigned agency based on category (if provided)
                let assigned_agency = 'MDRRMO';
                const draftCategory = (category && category !== 'draft') ? category : null;
                if (draftCategory) {
                    const cat = draftCategory.toLowerCase();
                    if (cat === 'fire') {
                        assigned_agency = 'BFP';
                    } else if (cat === 'crime' || cat === 'police') {
                        assigned_agency = 'PNP';
                    } else if (cat === 'barangay') {
                        assigned_agency = 'Barangay';
                    } else {
                        assigned_agency = 'MDRRMO';
                    }
                }

                let ts = Date.now();
                if (createdAt) {
                    if (typeof createdAt === 'number') {
                        ts = createdAt;
                    } else if (typeof createdAt === 'string') {
                        const parsed = Number(createdAt);
                        if (!isNaN(parsed) && parsed > 0) {
                            ts = parsed;
                        } else {
                            const dateParsed = Date.parse(createdAt);
                            ts = !isNaN(dateParsed) ? dateParsed : Date.now();
                        }
                    }
                }
                normalizedReport = {
                    id: draftId,
                    category: draftCategory,
                    details: details || `Emergency report prepared by ${reporter || 'Citizen'}`,
                    lat: lat || 16.1086,
                    lng: lng || 120.5424,
                    barangay: barangay,
                    reporter: reporter || 'Unknown Citizen',
                    reporterPhone: phone,
                    media: media || [],
                    createdAt: ts,
                    networkReceivedAt: Date.now(),
                    status: 'draft',
                    assignedUnit: null,
                    reporterId: reporterId,
                    responseProgress: null,
                    has_sent_messages: false,
                    assigned_agency: assigned_agency
                };

                try {
                    await conn.query(
                        "INSERT INTO incidents (id, category, details, media, lat, lng, reporter, reporterPhone, reporterId, createdAt, networkReceivedAt, barangay, status, assignedUnit, responseProgress, assigned_agency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE category = VALUES(category), details = VALUES(details), media = VALUES(media), status = VALUES(status), assignedUnit = VALUES(assignedUnit), responseProgress = VALUES(responseProgress), assigned_agency = VALUES(assigned_agency)",
                        [normalizedReport.id, normalizedReport.category, normalizedReport.details, JSON.stringify(normalizedReport.media || []), normalizedReport.lat, normalizedReport.lng, normalizedReport.reporter, normalizedReport.reporterPhone, reporterId, normalizedReport.createdAt, normalizedReport.networkReceivedAt, normalizedReport.barangay, normalizedReport.status, normalizedReport.assignedUnit, normalizedReport.responseProgress, normalizedReport.assigned_agency]
                    );
                } catch (insertErr) {
                    if (insertErr.code === 'ER_BAD_NULL_ERROR' || insertErr.errno === 1048 || (insertErr.message && insertErr.message.includes("'category' cannot be null"))) {
                        console.warn("Self-healing: modifying incidents.category to allow NULL and retrying draft insert...");
                        await conn.query("ALTER TABLE incidents MODIFY COLUMN category VARCHAR(50) NULL");
                        await conn.query(
                            "INSERT INTO incidents (id, category, details, media, lat, lng, reporter, reporterPhone, reporterId, createdAt, networkReceivedAt, barangay, status, assignedUnit, responseProgress, assigned_agency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE category = VALUES(category), details = VALUES(details), media = VALUES(media), status = VALUES(status), assignedUnit = VALUES(assignedUnit), responseProgress = VALUES(responseProgress), assigned_agency = VALUES(assigned_agency)",
                            [normalizedReport.id, normalizedReport.category, normalizedReport.details, JSON.stringify(normalizedReport.media || []), normalizedReport.lat, normalizedReport.lng, normalizedReport.reporter, normalizedReport.reporterPhone, reporterId, normalizedReport.createdAt, normalizedReport.networkReceivedAt, normalizedReport.barangay, normalizedReport.status, normalizedReport.assignedUnit, normalizedReport.responseProgress, normalizedReport.assigned_agency]
                        );
                    } else {
                        throw insertErr;
                    }
                }

                await conn.commit();
            } catch (txErr) {
                await conn.rollback();
                throw txErr;
            } finally {
                conn.release();
            }

            // Real-time synchronization for cancelled incidents
            for (let incId of cancelledIncidents) {
                const [rows] = await pool.query("SELECT * FROM incidents WHERE id=?", [incId]);
                const updatedInc = rows.length > 0 ? rows[0] : { id: incId, status: 'cancelled' };
                io.emit('incident_status_changed', updatedInc);
                io.emit('incident-updated', updatedInc);
                io.emit('incident-cancelled', { id: incId });
            }

            const dbState = await getDBState();
            io.emit('init-state', dbState);
            io.emit('new-incident-alert', normalizedReport);
            return res.json({ success: true, incident: normalizedReport });
        } else {
            // JSON Database Simulation Fallback
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!db.incidents) db.incidents = [];
            if (!db.incident_events) db.incident_events = [];

            const existing = db.incidents.filter(i =>
                (String(i.reporterId) === String(reporterId) || (phone && i.reporterPhone === phone)) &&
                !['resolved', 'cancelled', 'closed', 'draft'].includes((i.status || '').toLowerCase())
            );

            let cancelledIncidents = [];
            if (existing.length > 0) {
                if (!forceNew) {
                    const inc = existing[0];
                    inc.events = db.incident_events.filter(e => e.incident_id === inc.id).sort((a,b) => a.timestamp - b.timestamp);
                    return res.status(409).json({ success: false, error: "Existing emergency found.", incident: inc });
                }

                for (let inc of existing) {
                    if (inc.id !== draftId) {
                        const prevStatus = inc.status;
                        inc.status = 'cancelled';
                        if (inc.assignedVehicle && db.rescue_vehicles) {
                            const v = db.rescue_vehicles.find(vh => vh.id === inc.assignedVehicle || vh.name === inc.assignedVehicle);
                            if (v) v.status = 'Available';
                        }
                        if (inc.assignedUnit && db.responders) {
                            const r = db.responders.find(rp => rp.id === inc.assignedUnit);
                            if (r) r.status = 'available';
                        }
                        db.incident_events.push({
                            id: Date.now() + Math.floor(Math.random() * 1000),
                            incident_id: inc.id,
                            ticket_code: inc.ticketCode || inc.id,
                            event_type: 'Cancelled',
                            previous_status: prevStatus,
                            new_status: 'cancelled',
                            actor_role: 'Citizen App',
                            timestamp: Date.now()
                        });
                        cancelledIncidents.push(inc);
                    }
                }
            }

            // Remove old draft
            db.incidents = db.incidents.filter(i => i.id !== draftId);
            db.incident_events = db.incident_events.filter(e => e.incident_id !== draftId);

            let barangay = normalizeBarangayName(req.body.barangay) || req.body.barangay || null;
            if (!barangay && lat && lng) {
                const pozBgy = barangayService.findPozorrubioBarangay(Number(lat), Number(lng));
                if (pozBgy && pozBgy.name) barangay = pozBgy.name;
            }
            if (!barangay && reporterId && db.users) {
                const u = db.users.find(usr => String(usr.id) === String(reporterId));
                if (u) barangay = normalizeBarangayName(u.barangay || u.address);
            }

            let assigned_agency = 'MDRRMO';
            const draftCategory = (category && category !== 'draft') ? category : null;
            if (draftCategory) {
                const cat = draftCategory.toLowerCase();
                if (cat === 'fire') {
                    assigned_agency = 'BFP';
                } else if (cat === 'crime' || cat === 'police') {
                    assigned_agency = 'PNP';
                } else if (cat === 'barangay') {
                    assigned_agency = 'Barangay';
                } else {
                    assigned_agency = 'MDRRMO';
                }
            }

            let ts = Date.now();
            if (createdAt) {
                if (typeof createdAt === 'number') {
                    ts = createdAt;
                } else if (typeof createdAt === 'string') {
                    const parsed = Number(createdAt);
                    if (!isNaN(parsed) && parsed > 0) {
                        ts = parsed;
                    } else {
                        const dateParsed = Date.parse(createdAt);
                        ts = !isNaN(dateParsed) ? dateParsed : Date.now();
                    }
                }
            }
            const normalizedReport = {
                id: draftId,
                category: draftCategory,
                details: details || `Emergency report prepared by ${reporter || 'Citizen'}`,
                lat: lat || 16.1086,
                lng: lng || 120.5424,
                barangay: barangay,
                reporter: reporter || 'Unknown Citizen',
                reporterPhone: phone,
                media: media || [],
                createdAt: ts,
                networkReceivedAt: Date.now(),
                status: 'draft',
                assignedUnit: null,
                reporterId: reporterId,
                responseProgress: null,
                has_sent_messages: false,
                assigned_agency: assigned_agency
            };

            db.incidents.unshift(normalizedReport);
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));

            for (let inc of cancelledIncidents) {
                io.emit('incident_status_changed', inc);
                io.emit('incident-updated', inc);
                io.emit('incident-cancelled', { id: inc.id });
            }

            io.emit('init-state', db);
            io.emit('new-incident-alert', normalizedReport);
            return res.json({ success: true, incident: normalizedReport });
        }
    } catch(e) {
        console.error("Draft creation error:", e);
        res.status(500).json({ success: false, error: e.message || "Failed to cancel existing report and start new session." });
    }
});

// Delete Draft endpoint
app.delete('/api/incidents/draft/:userId', async (req, res) => {
    try {
        const userId = req.params.userId;
        const draftId = `DRAFT-${userId}`;
        if (useMySQL) {
            await pool.query("DELETE FROM incident_events WHERE incident_id = ?", [draftId]);
            await pool.query("DELETE FROM incidents WHERE id = ?", [draftId]);
            io.emit('incident-deleted', { id: draftId });
            res.json({ success: true });
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (db.incidents) db.incidents = db.incidents.filter(i => i.id !== draftId);
            if (db.incident_events) db.incident_events = db.incident_events.filter(e => e.incident_id !== draftId);
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            io.emit('incident-deleted', { id: draftId });
            res.json({ success: true });
        }
    } catch(e) {
        console.error("Draft deletion error:", e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// Check for active incident for a user
app.get('/api/incidents/active', async (req, res) => {
    try {
        const { userId, phone } = req.query;
        if (!userId && !phone) {
            return res.status(400).json({ success: false, error: "Missing userId or phone" });
        }
        const access = await checkCitizenIdVerificationAccess(req, userId);
        if (!access.allowed) {
            return res.status(403).json({
                success: false,
                status: access.status,
                error: access.error
            });
        }
        
        const state = await getDBState();
        const activeIncident = (state.incidents || []).find(i => {
            const matchUser = (userId && String(i.reporterId) === String(userId)) || (phone && i.reporterPhone === phone);
            const status = i.status ? i.status.toLowerCase() : "";
            const isActive = status !== 'resolved' && status !== 'closed' && status !== 'cancelled' && status !== 'draft';
            return matchUser && isActive;
        });

        if (activeIncident) {
            res.json({ success: true, hasActive: true, active: true, incident: activeIncident });
        } else {
            res.json({ success: true, hasActive: false, active: false });
        }
    } catch (e) {
        console.error("Check active incident error:", e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// Submit SOS Report (HTTP fallback for socket 'citizen-sos-report')
app.post('/api/incidents', async (req, res) => {
    try {
        let report = req.body;
        const access = await checkCitizenIdVerificationAccess(req, report ? report.reporterId : null);
        if (!access.allowed) {
            return res.status(403).json({
                success: false,
                status: access.status,
                error: access.error
            });
        }
        let isNewEmergency = false;
        let oldDraftId = null;

        if (!report.id || report.id === 'draft' || report.id.startsWith('DRAFT-')) {
            // BACKEND PROTECTION: Ensure the user does not already have an active emergency
            if (useMySQL && report.reporterId) {
                const [existing] = await pool.query(
                    "SELECT * FROM incidents WHERE (reporterId = ? OR reporterPhone = ?) AND status NOT IN ('resolved', 'cancelled', 'closed', 'draft')",
                    [report.reporterId, report.reporterPhone || '']
                );
                if (existing.length > 0) {
                    if (!report.forceNew) {
                        return res.status(409).json({ success: false, error: "Active emergency report already exists.", incident: existing[0] });
                    } else {
                        for (let inc of existing) {
                            if (inc.id !== report.id) {
                                await pool.query("UPDATE incidents SET status='cancelled' WHERE id=?", [inc.id]);
                                if (inc.assignedVehicle) {
                                    await pool.query("UPDATE rescue_vehicles SET status='Available' WHERE id=? OR name=?", [inc.assignedVehicle, inc.assignedVehicle]);
                                }
                                if (inc.assignedUnit) {
                                    await pool.query("UPDATE responders SET status='available' WHERE id=?", [inc.assignedUnit]);
                                }
                            }
                        }
                    }
                }
            } else if (!useMySQL && report.reporterId) {
                const dbState = await getDBState();
                const existing = (dbState.incidents || []).filter(i =>
                    (String(i.reporterId) === String(report.reporterId) || (report.reporterPhone && i.reporterPhone === report.reporterPhone)) &&
                    !['resolved', 'cancelled', 'closed', 'draft'].includes((i.status || '').toLowerCase())
                );
                if (existing.length > 0) {
                    if (!report.forceNew) {
                        return res.status(409).json({ success: false, error: "Active emergency report already exists.", incident: existing[0] });
                    } else {
                        for (let inc of existing) {
                            if (inc.id !== report.id) {
                                inc.status = 'cancelled';
                                if (inc.assignedVehicle && db.rescue_vehicles) {
                                    const v = db.rescue_vehicles.find(vh => vh.id === inc.assignedVehicle || vh.name === inc.assignedVehicle);
                                    if (v) v.status = 'Available';
                                }
                                if (inc.assignedUnit && db.responders) {
                                    const r = db.responders.find(rsp => rsp.id === inc.assignedUnit);
                                    if (r) r.status = 'available';
                                }
                            }
                        }
                    }
                }
            }

            isNewEmergency = true;
            if (report.id && report.id.startsWith('DRAFT-')) {
                oldDraftId = report.id;
            }
            report.id = await generateUniqueTicketNumber();
        }

        // Ensure timestamps are BIGINT (epoch ms) to match database schema
        if (typeof report.createdAt === 'string') {
            report.createdAt = new Date(report.createdAt).getTime();
        }
        report.networkReceivedAt = Date.now();

        // Fetch previous state to detect if this is an activation
        let previousStatus = null;
        if (!isNewEmergency) {
            if (useMySQL) {
                const [rows] = await pool.query("SELECT status FROM incidents WHERE id=?", [report.id]);
                if (rows.length > 0) {
                    previousStatus = rows[0].status;
                } else {
                    isNewEmergency = true; // Offline mobile app generated this ID
                }
            } else {
                const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                const inc = db.incidents.find(i => i.id === report.id);
                if (inc) {
                    previousStatus = inc.status;
                } else {
                    isNewEmergency = true;
                }
            }
        }

        const isActivation = isNewEmergency || (previousStatus && previousStatus.toLowerCase() === 'draft' && report.status.toLowerCase() !== 'draft');

        // This is an update (or new insert) to an existing incident
        await addIncident(report);
        
        // Migrate messages and delete old draft record if one existed
        if (oldDraftId) {
            if (useMySQL && pool) {
                await pool.query("UPDATE messages SET incident_id = ? WHERE incident_id = ?", [report.id, oldDraftId]);
                await pool.query("DELETE FROM incidents WHERE id = ?", [oldDraftId]);
            } else {
                const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                if (db.messages) {
                    db.messages.forEach(m => {
                        if (String(m.incident_id) === String(oldDraftId)) {
                            m.incident_id = report.id;
                        }
                    });
                }
                db.incidents = db.incidents.filter(i => i.id !== oldDraftId);
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
            io.emit('incident-deleted', { id: oldDraftId });
        }
        
        if (isNewEmergency) {
            io.emit('new-incident-alert', report);
        } else {
            io.emit('incident-updated', report);
        }
        console.log(`SOS HTTP POST Saved: ${report.id}`);
        
        if (isActivation) {
            await recordIncidentEvent(report.id, report.id, 'SOS alert activated', previousStatus, report.status, 'Citizen App');
            io.emit('incident_status_changed', report);
        } else {
            await recordIncidentEvent(report.id, report.id, 'Emergency Details Updated', null, report.status, 'Citizen App');
        }

        // Persist Selected Emergency message in messages table so all devices see it
        if (report.category && report.category.toLowerCase() !== 'draft') {
            const catUpper = report.category.toUpperCase();
            const rawCreated = report.createdAt;
            const incTs = isNaN(Number(rawCreated)) ? (Date.parse(rawCreated) || Date.now()) : Number(rawCreated);
            let repProfile = null;
            let repGender = null;

            if (useMySQL && pool) {
                try {
                    const [existingCat] = await pool.query(
                        "SELECT id FROM messages WHERE incident_id = ? AND (message_content LIKE 'Selected Emergency:%' OR message_content LIKE 'Selected Category:%')",
                        [report.id]
                    );
                    if (existingCat.length === 0) {
                        if (report.reporterId) {
                            const [userRows] = await pool.query("SELECT profile_image, gender FROM users WHERE id = ?", [report.reporterId]);
                            if (userRows && userRows.length > 0) {
                                repProfile = userRows[0].profile_image;
                                repGender = userRows[0].gender;
                            }
                        }
                        const [insResult] = await pool.query(
                            "INSERT INTO messages (incident_id, sender_id, sender_role, message_type, message_content, media_url, timestamp) VALUES (?, ?, 'Citizen App', 'text', ?, NULL, ?)",
                            [report.id, report.reporterId ? String(report.reporterId) : '0', `Selected Emergency: ${catUpper}`, incTs]
                        );
                        io.emit('chat-message-receive', {
                            id: insResult.insertId,
                            incident_id: report.id,
                            sender_id: report.reporterId ? String(report.reporterId) : '0',
                            sender_role: 'Citizen App',
                            message_type: 'text',
                            message_content: `Selected Emergency: ${catUpper}`,
                            media_url: null,
                            timestamp: incTs,
                            sender_profile_image: repProfile,
                            sender_gender: repGender
                        });
                    }
                } catch (msgErr) {
                    console.error("Failed to insert Selected Emergency message:", msgErr);
                }
            } else {
                const dbState = await getDBState();
                dbState.messages = dbState.messages || [];
                const hasCat = dbState.messages.some(m => String(m.incident_id) === String(report.id) && (m.message_content || '').toUpperCase().includes(`SELECTED EMERGENCY: ${catUpper}`));
                if (!hasCat) {
                    const catMsg = {
                        id: `cat-${report.id}-${Date.now()}`,
                        incident_id: report.id,
                        sender_id: report.reporterId ? String(report.reporterId) : '0',
                        sender_role: 'Citizen App',
                        message_type: 'text',
                        message_content: `Selected Emergency: ${catUpper}`,
                        media_url: null,
                        timestamp: incTs,
                        sender_profile_image: null,
                        sender_gender: null
                    };
                    dbState.messages.push(catMsg);
                    await saveDBState(dbState);
                    io.emit('chat-message-receive', catMsg);
                }
            }
        }

        res.json({ success: true, ticketNumber: report.id, incident: report });
    } catch (e) {
        console.error("SOS HTTP POST save error:", e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// ============================================================================
// BARANGAY EMERGENCY PUSH BUTTON WORKFLOW (ESP32 + BARANGAY + MDRRMO)
// ============================================================================

const { verifyAdmin: verifyAdminMiddleware, JWT_SECRET: ADMIN_JWT_SECRET } = require('./middleware/auth.js');
const jwtLib = require('jsonwebtoken');

function normalizeBrgyKey(val) {
    return String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();
}

const DEFAULT_HARDWARE_DEVICES = [
    { device_id: 'ALERTO-BRGY-BUNEG-01', secret_token: 'brgy_buneg_secret_key_123', barangay: 'Buneg' },
    { device_id: 'ALERTO-DEMO-01', secret_token: 'demo_secret_key_123', barangay: 'Buneg' },
    { device_id: 'ALERTO-BRGY-POBLACION-01', secret_token: 'brgy_poblacion_secret_key_123', barangay: 'Poblacion I' }
];

async function authenticateEsp32Device(device_id, secret_token, requestedBarangay) {
    if (!device_id || !secret_token) {
        return { ok: false, status: 401, error: "Unauthorized Hardware Device: Missing credentials." };
    }

    const state = await getDBState();
    let devices = state.hardware_devices || [];
    DEFAULT_HARDWARE_DEVICES.forEach(def => {
        if (!devices.some(d => d.device_id === def.device_id)) {
            devices.push({ ...def, last_connection: null, last_press: null, status: 'online' });
        }
    });

    const device = devices.find(d => d.device_id === device_id && d.secret_token === secret_token);
    if (!device) {
        return { ok: false, status: 401, error: "Unauthorized Hardware Device." };
    }

    const assignedBrgy = normalizeBarangayName(device.barangay) || device.barangay;
    if (requestedBarangay) {
        const reqBrgyKey = normalizeBrgyKey(requestedBarangay);
        const assignedBrgyKey = normalizeBrgyKey(assignedBrgy);
        if (reqBrgyKey && reqBrgyKey !== assignedBrgyKey) {
            return {
                ok: false,
                status: 403,
                error: `Access denied: Device ${device_id} is restricted strictly to Barangay ${assignedBrgy}.`
            };
        }
    }

    return { ok: true, device: { ...device, barangay: assignedBrgy } };
}

// 1a. ESP32 Heartbeat Endpoint (Tracks Device Online/Offline & Last Connection)
app.post('/api/hardware/heartbeat', async (req, res) => {
    try {
        const { device_id, secret_token, barangay } = req.body;
        const auth = await authenticateEsp32Device(device_id, secret_token, barangay);
        if (!auth.ok) {
            return res.status(auth.status).json({ success: false, error: auth.error });
        }

        const ts = Date.now();
        const assignedBarangay = auth.device.barangay;

        if (useMySQL && pool) {
            await pool.query(
                "INSERT INTO hardware_devices (device_id, secret_token, barangay, last_connection, status) VALUES (?, ?, ?, ?, 'online') ON DUPLICATE KEY UPDATE last_connection = VALUES(last_connection), status = 'online'",
                [device_id, secret_token, assignedBarangay, ts]
            );
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!db.hardware_devices) db.hardware_devices = [];
            let dev = db.hardware_devices.find(d => d.device_id === device_id);
            if (!dev) {
                dev = { device_id, secret_token, barangay: assignedBarangay, last_connection: ts, last_press: null, status: 'online' };
                db.hardware_devices.push(dev);
            } else {
                dev.last_connection = ts;
                dev.status = 'online';
            }
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        const statusPayload = {
            device_id,
            barangay: assignedBarangay,
            online: true,
            last_connection: ts,
            last_press: auth.device.last_press || null
        };

        io.to(`barangay:${normalizeBrgyKey(assignedBarangay)}`).emit('hardware-device-status', statusPayload);
        io.to('role:mdrrmo_admin').emit('hardware-device-status', statusPayload);

        res.json({ success: true, device: statusPayload });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Track active open BARANGAY EMERGENCY REPORT modals per barangay to prevent duplicate/spam triggers
const activeBarangayModalLocks = new Map(); // brgyKey -> Map(socketId -> openedAtMs)
const ACTIVE_MODAL_LOCK_TTL_MS = 5 * 60 * 1000; // 5-minute safety auto-expiry

function setBarangayModalLock(brgyKey, socketId, isOpen) {
    if (!brgyKey || !socketId) return;
    if (isOpen) {
        if (!activeBarangayModalLocks.has(brgyKey)) {
            activeBarangayModalLocks.set(brgyKey, new Map());
        }
        activeBarangayModalLocks.get(brgyKey).set(socketId, Date.now());
    } else {
        const sockMap = activeBarangayModalLocks.get(brgyKey);
        if (sockMap) {
            sockMap.delete(socketId);
            if (sockMap.size === 0) activeBarangayModalLocks.delete(brgyKey);
        }
    }
}

function clearAllBarangayModalLocks(brgyKey) {
    if (!brgyKey) return;
    activeBarangayModalLocks.delete(brgyKey);
}

function releaseSocketModalLocks(socketId) {
    if (!socketId) return;
    for (const [brgyKey, sockMap] of activeBarangayModalLocks.entries()) {
        sockMap.delete(socketId);
        if (sockMap.size === 0) activeBarangayModalLocks.delete(brgyKey);
    }
}

function hasActiveBarangayModalLock(brgyKey) {
    if (!brgyKey) return false;
    const sockMap = activeBarangayModalLocks.get(brgyKey);
    if (!sockMap || sockMap.size === 0) return false;
    const now = Date.now();
    for (const [sid, openedAt] of sockMap.entries()) {
        if ((now - openedAt) > ACTIVE_MODAL_LOCK_TTL_MS || !io.sockets.sockets.has(sid)) {
            sockMap.delete(sid);
        }
    }
    if (sockMap.size === 0) {
        activeBarangayModalLocks.delete(brgyKey);
        return false;
    }
    return true;
}

// 1b. ESP32 Physical Push Button Trigger Endpoint (Opens Modal ONLY — No Auto Report/Alert/Dispatch)
app.post('/api/hardware/trigger', async (req, res) => {
    try {
        const { device_id, secret_token, barangay, event_nonce, press_sequence } = req.body;
        const auth = await authenticateEsp32Device(device_id, secret_token, barangay);
        if (!auth.ok) {
            return res.status(auth.status).json({ success: false, error: auth.error });
        }

        const ts = Date.now();
        const resolvedBarangay = auth.device.barangay;
        const brgyKey = normalizeBrgyKey(resolvedBarangay);
        const brgyRoom = `barangay:${brgyKey}`;

        const state = await getDBState();
        const existingEvents = state.hardware_button_events || [];

        // 1) Deduplicate by event_nonce OR rapid hold/bounce within 1500ms for the same device
        const duplicateEvent = existingEvents.find(ev => {
            if (event_nonce && ev.event_nonce && ev.event_nonce === event_nonce) return true;
            if (ev.device_id === device_id && (ts - Number(ev.created_at || 0)) < 1500) return true;
            return false;
        });

        if (duplicateEvent) {
            return res.status(200).json({
                success: true,
                duplicate: true,
                deduplicated: true,
                modal_already_open: false,
                message: `Duplicate/held press ignored for Barangay ${resolvedBarangay}`,
                barangay: resolvedBarangay,
                event: duplicateEvent,
                trigger: duplicateEvent
            });
        }

        // 2) Anti-spam lock: If the Barangay Emergency Report modal is ALREADY open OR an active button event
        //    is still awaiting action ('pending', 'delivered', or 'acknowledged' within TTL), ignore repeated presses.
        const modalLockedBySocket = hasActiveBarangayModalLock(brgyKey);
        const activeOpenEvent = existingEvents.find(ev => {
            if (normalizeBrgyKey(ev.barangay) !== brgyKey) return false;
            const st = String(ev.status || '').toLowerCase();
            if (!['pending', 'delivered', 'acknowledged'].includes(st)) return false;
            return (ts - Number(ev.created_at || 0)) < ACTIVE_MODAL_LOCK_TTL_MS;
        });

        if (modalLockedBySocket || activeOpenEvent) {
            return res.status(200).json({
                success: true,
                duplicate: true,
                deduplicated: true,
                modal_already_open: true,
                message: `Emergency modal is already open/active for Barangay ${resolvedBarangay}. Additional press ignored to prevent spam.`,
                barangay: resolvedBarangay,
                event: activeOpenEvent || null,
                trigger: activeOpenEvent || null
            });
        }

        const eventId = `HW-EVT-${ts}-${Math.floor(100 + Math.random() * 900)}`;
        const roomSockets = io.sockets.adapter.rooms.get(brgyRoom);
        const isDashboardOnline = Boolean(roomSockets && roomSockets.size > 0);

        const triggerEvent = {
            id: eventId,
            device_id,
            barangay: resolvedBarangay,
            event_nonce: event_nonce || `${device_id}-${ts}`,
            press_sequence: press_sequence !== undefined ? Number(press_sequence) : null,
            status: isDashboardOnline ? 'delivered' : 'pending',
            acknowledged_by: null,
            report_id: null,
            created_at: ts,
            updated_at: ts,
            timestamp: ts,
            message: `Physical Emergency Push Button pressed in Barangay ${resolvedBarangay}`
        };

        if (useMySQL && pool) {
            await pool.query(
                "INSERT INTO hardware_devices (device_id, secret_token, barangay, last_connection, last_press, status) VALUES (?, ?, ?, ?, ?, 'online') ON DUPLICATE KEY UPDATE last_connection = VALUES(last_connection), last_press = VALUES(last_press), status = 'online'",
                [device_id, secret_token, resolvedBarangay, ts, ts]
            );
            await pool.query(
                "INSERT INTO hardware_button_events (id, device_id, barangay, event_nonce, press_sequence, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [triggerEvent.id, triggerEvent.device_id, triggerEvent.barangay, triggerEvent.event_nonce, triggerEvent.press_sequence, triggerEvent.status, ts, ts]
            );
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!db.hardware_devices) db.hardware_devices = DEFAULT_HARDWARE_DEVICES.map(d => ({ ...d, last_connection: null, last_press: null, status: 'online' }));
            let dev = db.hardware_devices.find(d => d.device_id === device_id);
            if (!dev) {
                dev = { device_id, secret_token, barangay: resolvedBarangay, last_connection: ts, last_press: ts, status: 'online' };
                db.hardware_devices.push(dev);
            } else {
                dev.last_connection = ts;
                dev.last_press = ts;
                dev.status = 'online';
            }
            if (!db.hardware_button_events) db.hardware_button_events = [];
            db.hardware_button_events.unshift(triggerEvent);
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        // Emit ONLY to the authorized Barangay room (and device status update)
        io.to(brgyRoom).emit('barangay-hardware-button-pressed', triggerEvent);
        io.to(brgyRoom).emit('hardware-device-status', {
            device_id,
            barangay: resolvedBarangay,
            online: true,
            last_connection: ts,
            last_press: ts
        });

        console.log(`[HARDWARE TRIGGER] Barangay ${resolvedBarangay} Button Event (${triggerEvent.id}) recorded [${triggerEvent.status}]`);

        res.status(200).json({
            success: true,
            duplicate: false,
            deduplicated: false,
            queued_for_reconnect: !isDashboardOnline,
            message: `Barangay ${resolvedBarangay} Hardware Button Event Recorded`,
            barangay: resolvedBarangay,
            event: triggerEvent,
            trigger: triggerEvent
        });
    } catch (e) {
        console.error("Hardware trigger error:", e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// 1c. Acknowledge or Dismiss a Hardware Button Event (Prevents Re-Opening Modal After Handled)
app.post('/api/barangay/hardware-events/:id/acknowledge', verifyAdminMiddleware(['barangay_admin']), async (req, res) => {
    try {
        const eventId = req.params.id;
        const actionStatus = req.body.status === 'dismissed' ? 'dismissed' : 'acknowledged';
        const userBrgyKey = normalizeBrgyKey(req.admin.barangay);
        const officialName = req.admin.name || 'Barangay Official';
        const ts = Date.now();

        if (actionStatus === 'dismissed') {
            clearAllBarangayModalLocks(userBrgyKey);
        }

        if (eventId === 'active') {
            // Clear any open/unclosed hardware events for this barangay when the modal is closed
            if (useMySQL && pool) {
                const [rows] = await pool.query(
                    "SELECT id, barangay FROM hardware_button_events WHERE status IN ('pending', 'delivered', 'acknowledged')"
                );
                const matchingIds = rows.filter(r => normalizeBrgyKey(r.barangay) === userBrgyKey).map(r => r.id);
                if (matchingIds.length > 0) {
                    await pool.query(
                        `UPDATE hardware_button_events SET status = ?, acknowledged_by = ?, updated_at = ? WHERE id IN (${matchingIds.map(() => '?').join(',')})`,
                        [actionStatus, officialName, ts, ...matchingIds]
                    );
                }
            } else {
                const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                let changed = false;
                (db.hardware_button_events || []).forEach(ev => {
                    if (normalizeBrgyKey(ev.barangay) === userBrgyKey && ['pending', 'delivered', 'acknowledged'].includes(String(ev.status || '').toLowerCase())) {
                        ev.status = actionStatus;
                        ev.acknowledged_by = officialName;
                        ev.updated_at = ts;
                        changed = true;
                    }
                });
                if (changed) fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
            return res.json({ success: true, id: 'active', status: actionStatus });
        }

        if (useMySQL && pool) {
            const [rows] = await pool.query("SELECT * FROM hardware_button_events WHERE id = ?", [eventId]);
            if (rows.length === 0) return res.status(404).json({ success: false, error: "Button event not found." });
            if (normalizeBrgyKey(rows[0].barangay) !== userBrgyKey) {
                return res.status(403).json({ success: false, error: "Access denied to another barangay's button event." });
            }
            await pool.query(
                "UPDATE hardware_button_events SET status = ?, acknowledged_by = ?, updated_at = ? WHERE id = ?",
                [actionStatus, officialName, ts, eventId]
            );
            if (actionStatus === 'dismissed') {
                // Also dismiss any other stale open events for this barangay so no queued spam modals can pop up later
                const [staleRows] = await pool.query(
                    "SELECT id, barangay FROM hardware_button_events WHERE status IN ('pending', 'delivered', 'acknowledged') AND id != ?",
                    [eventId]
                );
                const staleIds = staleRows.filter(r => normalizeBrgyKey(r.barangay) === userBrgyKey).map(r => r.id);
                if (staleIds.length > 0) {
                    await pool.query(
                        `UPDATE hardware_button_events SET status = 'dismissed', acknowledged_by = ?, updated_at = ? WHERE id IN (${staleIds.map(() => '?').join(',')})`,
                        [officialName, ts, ...staleIds]
                    );
                }
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const ev = (db.hardware_button_events || []).find(e => e.id === eventId);
            if (!ev) return res.status(404).json({ success: false, error: "Button event not found." });
            if (normalizeBrgyKey(ev.barangay) !== userBrgyKey) {
                return res.status(403).json({ success: false, error: "Access denied to another barangay's button event." });
            }
            ev.status = actionStatus;
            ev.acknowledged_by = officialName;
            ev.updated_at = ts;
            if (actionStatus === 'dismissed') {
                (db.hardware_button_events || []).forEach(other => {
                    if (other.id !== eventId && normalizeBrgyKey(other.barangay) === userBrgyKey && ['pending', 'delivered', 'acknowledged'].includes(String(other.status || '').toLowerCase())) {
                        other.status = 'dismissed';
                        other.acknowledged_by = officialName;
                        other.updated_at = ts;
                    }
                });
            }
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        res.json({ success: true, id: eventId, status: actionStatus });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// 2. Get Barangay Dashboard State (Device Status, Pending Offline Events, Event History, Flood Reports, Assistance Requests, Community Notifications)
app.get('/api/barangay/dashboard-state', verifyAdminMiddleware(['barangay_admin', 'mdrrmo_admin']), async (req, res) => {
    try {
        const requestedBrgy = req.query.barangay;
        let targetBrgy = req.admin.barangay;

        if (req.admin.type === 'barangay_admin') {
            if (requestedBrgy && normalizeBrgyKey(requestedBrgy) !== normalizeBrgyKey(req.admin.barangay)) {
                return res.status(403).json({ success: false, error: "Access denied to other barangay's dashboard state." });
            }
            targetBrgy = req.admin.barangay;
        } else if (requestedBrgy) {
            targetBrgy = requestedBrgy;
        }

        const state = await getDBState();
        const targetKey = normalizeBrgyKey(targetBrgy);
        const now = Date.now();

        let allDevices = state.hardware_devices || [];
        DEFAULT_HARDWARE_DEVICES.forEach(def => {
            if (!allDevices.some(d => d.device_id === def.device_id)) {
                allDevices.push({ ...def, last_connection: null, last_press: null, status: 'offline' });
            }
        });

        const brgyDevices = allDevices.filter(d => !targetKey || normalizeBrgyKey(d.barangay) === targetKey);
        const primaryDevice = brgyDevices[0] || {
            device_id: `ALERTO-BRGY-${(targetBrgy || 'BUNEG').toUpperCase().replace(/\s+/g, '-')}-01`,
            barangay: targetBrgy || 'Buneg',
            last_connection: null,
            last_press: null
        };
        const isOnline = Boolean(primaryDevice.last_connection && (now - Number(primaryDevice.last_connection)) < 90000);

        const buttonEvents = (state.hardware_button_events || []).filter(e => !targetKey || normalizeBrgyKey(e.barangay) === targetKey);
        // ONLY return truly offline-queued 'pending' events (NEVER re-return already 'delivered' or 'acknowledged' events!)
        const isModalCurrentlyOpen = hasActiveBarangayModalLock(targetKey);
        const pendingEvent = (!isModalCurrentlyOpen && req.admin.type === 'barangay_admin')
            ? (buttonEvents.find(e => e.status === 'pending') || null)
            : null;

        // If a pending offline event is being delivered via reconnect fetch, mark it delivered (and dismiss any older duplicate pending ones)
        if (pendingEvent && pendingEvent.status === 'pending' && req.admin.type === 'barangay_admin') {
            pendingEvent.status = 'delivered';
            if (useMySQL && pool) {
                await pool.query("UPDATE hardware_button_events SET status = 'delivered', updated_at = ? WHERE id = ?", [now, pendingEvent.id]);
                const olderPendingIds = buttonEvents.filter(e => e.status === 'pending' && e.id !== pendingEvent.id).map(e => e.id);
                if (olderPendingIds.length > 0) {
                    await pool.query(
                        `UPDATE hardware_button_events SET status = 'dismissed', updated_at = ? WHERE id IN (${olderPendingIds.map(() => '?').join(',')})`,
                        [now, ...olderPendingIds]
                    );
                }
            } else {
                const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                (db.hardware_button_events || []).forEach(x => {
                    if (x.id === pendingEvent.id) {
                        x.status = 'delivered';
                        x.updated_at = now;
                    } else if (normalizeBrgyKey(x.barangay) === targetKey && x.status === 'pending') {
                        x.status = 'dismissed';
                        x.updated_at = now;
                    }
                });
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }

        const floodReports = (state.flood_zones || []).filter(z => !targetKey || normalizeBrgyKey(z.barangay) === targetKey);
        const assistanceRequests = (state.barangay_assistance_requests || []).filter(r => !targetKey || normalizeBrgyKey(r.barangay) === targetKey);
        const communityNotifications = (state.barangay_notifications || []).filter(n => !targetKey || normalizeBrgyKey(n.barangay) === targetKey);

        res.json({
            success: true,
            barangay: targetBrgy,
            device: {
                device_id: primaryDevice.device_id,
                barangay: primaryDevice.barangay,
                online: isOnline,
                is_online: isOnline,
                status: isOnline ? 'Online' : 'Offline',
                last_connection: primaryDevice.last_connection || null,
                last_seen: primaryDevice.last_connection || null,
                last_press: primaryDevice.last_press || (buttonEvents[0] ? buttonEvents[0].created_at : null)
            },
            devices: brgyDevices.map(d => ({
                ...d,
                is_online: Boolean(d.last_connection && (now - Number(d.last_connection)) < 90000),
                last_seen: d.last_connection || null
            })),
            pending_event: pendingEvent,
            button_events: buttonEvents.slice(0, 30),
            flood_reports: floodReports,
            assistance_requests: assistanceRequests,
            community_notifications: communityNotifications,
            notifications: communityNotifications
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// 3. Get Active Flood Zones (Public & Dashboard Map Layer — All Flooded Barangays)
app.get('/api/flood-zones', async (req, res) => {
    try {
        const state = await getDBState();
        const activeZones = (state.flood_zones || []).filter(z => !['resolved', 'rejected', 'deleted', 'subsided'].includes(String(z.status || '').toLowerCase()));
        const sevRank = { low: 1, moderate: 2, high: 3, critical: 4 };
        const brgyMap = {};
        activeZones.forEach(z => {
            const b = z.barangay || 'Unknown';
            const sev = String(z.severity || 'high').toLowerCase();
            if (!brgyMap[b]) {
                brgyMap[b] = {
                    barangay: b,
                    active_zones: 0,
                    highest_severity: sev,
                    center_lat: z.center_lat || (Array.isArray(z.coordinates) && z.coordinates[0] && z.coordinates[0][0]) || null,
                    center_lng: z.center_lng || (Array.isArray(z.coordinates) && z.coordinates[0] && z.coordinates[0][1]) || null,
                    latest_update: Number(z.created_at) || 0
                };
            }
            brgyMap[b].active_zones += 1;
            if ((sevRank[sev] || 0) > (sevRank[brgyMap[b].highest_severity] || 0)) {
                brgyMap[b].highest_severity = sev;
            }
            if ((Number(z.created_at) || 0) > brgyMap[b].latest_update) {
                brgyMap[b].latest_update = Number(z.created_at) || 0;
            }
        });
        res.json({
            success: true,
            flood_zones: activeZones,
            flooded_barangays: Object.values(brgyMap)
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// 4A. Submit Barangay Flood Report (Option A: MAY BAHA DITO / FLOODED — Polygon + GeoJSON + Manual Submit)
async function handleCreateBarangayFloodReport(req, res) {
    try {
        const {
            trigger_event_id,
            device_id,
            shapeType,
            shape_type,
            coordinates,
            geojson,
            radius,
            severity,
            locationLabel,
            location_label,
            description,
            photo_url,
            lat,
            lng
        } = req.body;
        const resolvedShapeType = shape_type || shapeType || 'polygon';
        const resolvedLocationLabel = location_label || locationLabel || '';

        const resolvedBarangay = normalizeBarangayName(req.admin ? req.admin.barangay : req.body.barangay) || (req.admin && req.admin.barangay) || 'Buneg';
        const officialName = (req.admin && req.admin.name) || req.body.requestedBy || `Barangay ${resolvedBarangay} Official`;
        const ts = Date.now();

        const sevMap = {
            low: 'Low (Ankle Deep / Passable)',
            moderate: 'Moderate (Knee Deep / Caution)',
            high: 'High (Waist Deep / Evacuate Low-Lying Areas)',
            critical: 'Critical (Chest–Roof Deep / Immediate Rescue Needed)'
        };
        const sevKey = ['low', 'moderate', 'high', 'critical'].includes(String(severity || '').toLowerCase())
            ? String(severity).toLowerCase()
            : 'moderate';
        const sevLabel = sevMap[sevKey];

        const validCoords = Array.isArray(coordinates)
            ? coordinates.filter(pt => Array.isArray(pt) && pt.length >= 2 && !isNaN(Number(pt[0])) && !isNaN(Number(pt[1]))).map(pt => [Number(pt[0]), Number(pt[1])])
            : [];

        if (validCoords.length < 3 && resolvedShapeType !== 'circle') {
            return res.status(400).json({ success: false, error: "Please draw a flood polygon with at least 3 points on the map." });
        }

        // Compute centroid and build standard GeoJSON Polygon ([lng, lat] ring closed)
        let sumLat = 0, sumLng = 0;
        validCoords.forEach(pt => { sumLat += pt[0]; sumLng += pt[1]; });
        const centerLat = validCoords.length > 0 ? (sumLat / validCoords.length) : (Number(lat) || 16.1187);
        const centerLng = validCoords.length > 0 ? (sumLng / validCoords.length) : (Number(lng) || 120.5668);

        let ring = validCoords.map(pt => [Number(pt[1]), Number(pt[0])]);
        if (ring.length >= 3) {
            const first = ring[0];
            const last = ring[ring.length - 1];
            if (first[0] !== last[0] || first[1] !== last[1]) {
                ring.push([first[0], first[1]]);
            }
        }
        const computedGeoJSON = (geojson && typeof geojson === 'object' && geojson.type === 'Polygon')
            ? geojson
            : {
                type: 'Polygon',
                coordinates: [ring],
                properties: {
                    barangay: resolvedBarangay,
                    severity: sevKey
                }
            };

        const locText = (resolvedLocationLabel || '').trim() || `Barangay ${resolvedBarangay}`;
        const descText = (description || '').trim();
        if (!descText) {
            return res.status(400).json({ success: false, error: "Description is required before submitting a flood report." });
        }

        const floodId = `FLOOD-${ts}`;
        const resolvedDeviceId = device_id || `ALERTO-BRGY-${resolvedBarangay.toUpperCase().replace(/\s+/g, '-')}-01`;

        const savedFloodZone = {
            id: floodId,
            barangay: resolvedBarangay,
            device_id: resolvedDeviceId,
            trigger_event_id: trigger_event_id || null,
            incident_id: null,
            shape_type: resolvedShapeType,
            coordinates: validCoords,
            geojson: computedGeoJSON,
            radius: resolvedShapeType === 'circle' ? (Number(radius) || 180) : null,
            center_lat: centerLat,
            center_lng: centerLng,
            severity: sevKey,
            severity_label: sevLabel,
            location_label: locText,
            description: descText,
            photo_url: photo_url || null,
            created_by: officialName,
            verified_by: officialName,
            assigned_responder: null,
            status: 'Active',
            created_at: ts,
            updated_at: ts
        };

        // Immediately create barangay-scoped flood notification for Kabarangay (no MDRRMO approval needed)
        // Flood polygons are stored in flood_zones & shown on maps + Barangay Flood Reports — NOT added to Active Incident Logs.
        const autoNotification = {
            id: `BN-FLOOD-${ts}`,
            barangay: resolvedBarangay,
            title: `🌊 FLOOD ALERT: Barangay ${resolvedBarangay}`,
            message: `May baha sa ${locText} (${sevLabel}). ${descText} Tingnan ang mapa sa ALERTO-POZ para makita ang eksaktong binabahang lugar.`,
            severity: sevKey,
            sent_by: officialName,
            flood_zone_id: floodId,
            center_lat: centerLat,
            center_lng: centerLng,
            created_at: ts
        };

        if (useMySQL && pool) {
            await pool.query(
                `INSERT INTO flood_zones
                 (id, barangay, device_id, trigger_event_id, incident_id, shape_type, coordinates, geojson, radius, center_lat, center_lng, severity, location_label, description, photo_url, created_by, verified_by, status, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    savedFloodZone.id,
                    savedFloodZone.barangay,
                    savedFloodZone.device_id,
                    savedFloodZone.trigger_event_id,
                    savedFloodZone.incident_id,
                    savedFloodZone.shape_type,
                    JSON.stringify(savedFloodZone.coordinates),
                    JSON.stringify(savedFloodZone.geojson),
                    savedFloodZone.radius,
                    savedFloodZone.center_lat,
                    savedFloodZone.center_lng,
                    savedFloodZone.severity,
                    savedFloodZone.location_label,
                    savedFloodZone.description,
                    savedFloodZone.photo_url,
                    savedFloodZone.created_by,
                    savedFloodZone.verified_by,
                    savedFloodZone.status,
                    ts,
                    ts
                ]
            );
            await pool.query(
                "INSERT INTO barangay_notifications (id, barangay, title, message, severity, sent_by, flood_zone_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    autoNotification.id,
                    autoNotification.barangay,
                    autoNotification.title,
                    autoNotification.message,
                    autoNotification.severity,
                    autoNotification.sent_by,
                    autoNotification.flood_zone_id,
                    ts
                ]
            );
            if (trigger_event_id) {
                await pool.query(
                    "UPDATE hardware_button_events SET status = 'submitted', acknowledged_by = ?, report_id = ?, updated_at = ? WHERE id = ?",
                    [officialName, floodId, ts, trigger_event_id]
                );
            }
            // Clear any remaining open/delivered/acknowledged events for this barangay so modal cannot re-open
            const [openEvRows] = await pool.query(
                "SELECT id, barangay FROM hardware_button_events WHERE status IN ('pending', 'delivered', 'acknowledged')"
            );
            const openEvIds = openEvRows.filter(r => normalizeBrgyKey(r.barangay) === normalizeBrgyKey(resolvedBarangay)).map(r => r.id);
            if (openEvIds.length > 0) {
                await pool.query(
                    `UPDATE hardware_button_events SET status = 'dismissed', acknowledged_by = ?, updated_at = ? WHERE id IN (${openEvIds.map(() => '?').join(',')})`,
                    [officialName, ts, ...openEvIds]
                );
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!db.flood_zones) db.flood_zones = [];
            db.flood_zones.unshift(savedFloodZone);
            if (!db.barangay_notifications) db.barangay_notifications = [];
            db.barangay_notifications.unshift(autoNotification);
            if (Array.isArray(db.hardware_button_events)) {
                const brgyKeyNorm = normalizeBrgyKey(resolvedBarangay);
                db.hardware_button_events.forEach(ev => {
                    if (trigger_event_id && ev.id === trigger_event_id) {
                        ev.status = 'submitted';
                        ev.acknowledged_by = officialName;
                        ev.report_id = floodId;
                        ev.updated_at = ts;
                    } else if (normalizeBrgyKey(ev.barangay) === brgyKeyNorm && ['pending', 'delivered', 'acknowledged'].includes(String(ev.status || '').toLowerCase())) {
                        ev.status = 'dismissed';
                        ev.acknowledged_by = officialName;
                        ev.updated_at = ts;
                    }
                });
            }
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        clearAllBarangayModalLocks(normalizeBrgyKey(resolvedBarangay));

        const dbState = await getDBState();
        const brgyRoom = `barangay:${normalizeBrgyKey(resolvedBarangay)}`;

        // 1. Immediately notify Kabarangay (that barangay's room: residents + Barangay Dashboard)
        io.to(brgyRoom).emit('barangay-community-notification', autoNotification);
        // 2. Broadcast live flood alert & polygon so citizen web/mobile apps draw the flooded area immediately & filter notification to target barangay
        io.emit('barangay-flood-alert', {
            barangay: resolvedBarangay,
            floodZone: savedFloodZone,
            notification: autoNotification
        });
        // 3. Update all maps (MDRRMO Command Center sees all flooded barangays, plus Citizen Web/Mobile)
        io.emit('flood-zone-updated', {
            floodZone: savedFloodZone,
            flood_zones: dbState.flood_zones || []
        });
        io.emit('init-state', dbState);

        res.json({
            success: true,
            floodZone: savedFloodZone,
            floodReport: savedFloodZone,
            notification: autoNotification
        });
    } catch (e) {
        console.error("Barangay flood report submission error:", e);
        res.status(500).json({ success: false, error: e.message });
    }
}

app.post('/api/barangay/flood-reports', verifyAdminMiddleware(['barangay_admin']), handleCreateBarangayFloodReport);
app.post('/api/barangay/flood-alert', verifyAdminMiddleware(['barangay_admin']), handleCreateBarangayFloodReport);

// 4B. Submit Barangay Assistance Request (Option B: REQUEST MDRRMO / RESPONDER ASSISTANCE — Stored Separately)
app.post('/api/barangay/assistance-requests', verifyAdminMiddleware(['barangay_admin']), async (req, res) => {
    try {
        const {
            trigger_event_id,
            device_id,
            assistance_type,
            location_label,
            lat,
            lng,
            affected_people,
            description,
            photo_url
        } = req.body;

        const resolvedBarangay = normalizeBarangayName(req.admin.barangay) || req.admin.barangay;
        const officialName = req.admin.name || `Barangay ${resolvedBarangay} Official`;
        const ts = Date.now();

        const validTypes = [
            'Medical Assistance',
            'Rescue Team',
            'Additional Responders / Backup',
            'Evacuation Assistance',
            'Other'
        ];
        const resolvedType = validTypes.includes(assistance_type) ? assistance_type : 'Additional Responders / Backup';
        const locText = (location_label || '').trim();
        const descText = (description || '').trim();

        if (!locText || !descText) {
            return res.status(400).json({ success: false, error: "Exact location and description are required." });
        }

        const resolvedLat = Number(lat);
        const resolvedLng = Number(lng);
        if (
            lat === undefined || lat === null || lat === '' ||
            lng === undefined || lng === null || lng === '' ||
            isNaN(resolvedLat) || isNaN(resolvedLng) ||
            resolvedLat < -90 || resolvedLat > 90 ||
            resolvedLng < -180 || resolvedLng > 180
        ) {
            return res.status(400).json({
                success: false,
                error: "Please select a valid emergency location pin on the map before submitting."
            });
        }

        const reqId = `BRGY-REQ-${ts}`;
        const incidentId = await generateUniqueTicketNumber();
        const resolvedDeviceId = device_id || `ALERTO-BRGY-${resolvedBarangay.toUpperCase().replace(/\s+/g, '-')}-01`;

        const assistanceRecord = {
            id: reqId,
            barangay: resolvedBarangay,
            device_id: resolvedDeviceId,
            trigger_event_id: trigger_event_id || null,
            requested_by: officialName,
            incident_id: incidentId,
            assistance_type: resolvedType,
            location_label: locText,
            lat: resolvedLat,
            lng: resolvedLng,
            affected_people: affected_people !== undefined && affected_people !== null ? String(affected_people) : null,
            description: descText,
            photo_url: photo_url || null,
            assigned_responder: null,
            verified_by: null,
            status: 'Pending',
            created_at: ts,
            updated_at: ts
        };

        const peopleNote = assistanceRecord.affected_people ? ` [Affected People: ${assistanceRecord.affected_people}]` : '';
        const createdIncident = {
            id: incidentId,
            category: resolvedType === 'Medical Assistance' ? 'medical' : 'report',
            details: `[BARANGAY ASSISTANCE REQUEST - ${resolvedType.toUpperCase()}] ${locText}${peopleNote}: ${descText}`,
            lat: resolvedLat,
            lng: resolvedLng,
            reporter: officialName,
            reporterPhone: resolvedDeviceId,
            media: photo_url ? [photo_url] : [],
            createdAt: ts,
            networkReceivedAt: ts,
            barangay: resolvedBarangay,
            address: locText,
            status: 'pending',
            assignedUnit: null,
            assigned_agency: 'MDRRMO'
        };

        await addIncident(createdIncident);

        if (useMySQL && pool) {
            await pool.query(
                `INSERT INTO barangay_assistance_requests
                 (id, barangay, device_id, trigger_event_id, requested_by, incident_id, assistance_type, location_label, lat, lng, affected_people, description, photo_url, status, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)`,
                [
                    assistanceRecord.id,
                    assistanceRecord.barangay,
                    assistanceRecord.device_id,
                    assistanceRecord.trigger_event_id,
                    assistanceRecord.requested_by,
                    assistanceRecord.incident_id,
                    assistanceRecord.assistance_type,
                    assistanceRecord.location_label,
                    assistanceRecord.lat,
                    assistanceRecord.lng,
                    assistanceRecord.affected_people,
                    assistanceRecord.description,
                    assistanceRecord.photo_url,
                    ts,
                    ts
                ]
            );
            if (trigger_event_id) {
                await pool.query(
                    "UPDATE hardware_button_events SET status = 'submitted', acknowledged_by = ?, report_id = ?, updated_at = ? WHERE id = ?",
                    [officialName, reqId, ts, trigger_event_id]
                );
            }
            const [openEvRows] = await pool.query(
                "SELECT id, barangay FROM hardware_button_events WHERE status IN ('pending', 'delivered', 'acknowledged')"
            );
            const openEvIds = openEvRows.filter(r => normalizeBrgyKey(r.barangay) === normalizeBrgyKey(resolvedBarangay)).map(r => r.id);
            if (openEvIds.length > 0) {
                await pool.query(
                    `UPDATE hardware_button_events SET status = 'dismissed', acknowledged_by = ?, updated_at = ? WHERE id IN (${openEvIds.map(() => '?').join(',')})`,
                    [officialName, ts, ...openEvIds]
                );
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!db.barangay_assistance_requests) db.barangay_assistance_requests = [];
            db.barangay_assistance_requests.unshift(assistanceRecord);
            if (Array.isArray(db.hardware_button_events)) {
                const brgyKeyNorm = normalizeBrgyKey(resolvedBarangay);
                db.hardware_button_events.forEach(ev => {
                    if (trigger_event_id && ev.id === trigger_event_id) {
                        ev.status = 'submitted';
                        ev.acknowledged_by = officialName;
                        ev.report_id = reqId;
                        ev.updated_at = ts;
                    } else if (normalizeBrgyKey(ev.barangay) === brgyKeyNorm && ['pending', 'delivered', 'acknowledged'].includes(String(ev.status || '').toLowerCase())) {
                        ev.status = 'dismissed';
                        ev.acknowledged_by = officialName;
                        ev.updated_at = ts;
                    }
                });
            }
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        clearAllBarangayModalLocks(normalizeBrgyKey(resolvedBarangay));

        const dbState = await getDBState();
        io.emit('barangay-assistance-request', assistanceRecord);
        io.emit('new-incident-alert', createdIncident);
        io.emit('init-state', dbState);

        res.json({
            success: true,
            request: assistanceRecord,
            incident: createdIncident
        });
    } catch (e) {
        console.error("Barangay assistance request submission error:", e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// 5A. MDRRMO: Verify, Reject, Update Status & Assign Responder to Barangay Flood Report
app.put('/api/mdrrmo/flood-reports/:id', verifyAdminMiddleware(['mdrrmo_admin']), async (req, res) => {
    try {
        const floodId = req.params.id;
        const { status, assigned_responder, send_community_notification, notification_message } = req.body;
        const ts = Date.now();
        const mdrrmoAdminName = req.admin.name || 'MDRRMO Command Center';

        let updatedZone = null;
        if (useMySQL && pool) {
            const [rows] = await pool.query("SELECT * FROM flood_zones WHERE id = ?", [floodId]);
            if (rows.length === 0) return res.status(404).json({ success: false, error: "Flood report not found." });
            const current = rows[0];
            const nextStatus = status || current.status;
            const nextResponder = assigned_responder !== undefined ? assigned_responder : current.assigned_responder;

            await pool.query(
                "UPDATE flood_zones SET status = ?, assigned_responder = ?, verified_by = ?, updated_at = ? WHERE id = ?",
                [nextStatus, nextResponder, mdrrmoAdminName, ts, floodId]
            );
            if (current.incident_id) {
                const incStatus = nextStatus.toLowerCase() === 'resolved' ? 'resolved' : (nextStatus.toLowerCase() === 'rejected' ? 'cancelled' : (nextResponder ? 'dispatching' : 'pending'));
                await pool.query("UPDATE incidents SET status = ?, assignedUnit = ? WHERE id = ?", [incStatus, nextResponder || null, current.incident_id]);
            }
            const [updatedRows] = await pool.query("SELECT * FROM flood_zones WHERE id = ?", [floodId]);
            updatedZone = updatedRows[0];
            if (updatedZone && typeof updatedZone.coordinates === 'string') {
                try { updatedZone.coordinates = JSON.parse(updatedZone.coordinates); } catch(e) {}
            }
            if (updatedZone && typeof updatedZone.geojson === 'string') {
                try { updatedZone.geojson = JSON.parse(updatedZone.geojson); } catch(e) {}
            }
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const z = (db.flood_zones || []).find(x => x.id === floodId);
            if (!z) return res.status(404).json({ success: false, error: "Flood report not found." });
            if (status) z.status = status;
            if (assigned_responder !== undefined) z.assigned_responder = assigned_responder;
            z.verified_by = mdrrmoAdminName;
            z.updated_at = ts;
            if (z.incident_id && Array.isArray(db.incidents)) {
                const inc = db.incidents.find(i => i.id === z.incident_id);
                if (inc) {
                    const stLow = String(z.status || '').toLowerCase();
                    inc.status = stLow === 'resolved' ? 'resolved' : (stLow === 'rejected' ? 'cancelled' : (z.assigned_responder ? 'dispatching' : 'pending'));
                    if (assigned_responder !== undefined) inc.assignedUnit = assigned_responder;
                }
            }
            updatedZone = z;
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        let createdNotification = null;
        if (send_community_notification && updatedZone) {
            const notifId = `BN-${ts}`;
            const msgText = (notification_message || '').trim() || `Verified Flood Alert in ${updatedZone.location_label || 'Barangay ' + updatedZone.barangay} (Severity: ${updatedZone.severity.toUpperCase()}). ${updatedZone.description || ''}`;
            createdNotification = {
                id: notifId,
                barangay: updatedZone.barangay,
                title: `🌊 MDRRMO VERIFIED FLOOD ALERT: Brgy. ${updatedZone.barangay}`,
                message: msgText,
                severity: updatedZone.severity || 'high',
                sent_by: mdrrmoAdminName,
                flood_zone_id: updatedZone.id,
                created_at: ts
            };
            if (useMySQL && pool) {
                await pool.query(
                    "INSERT INTO barangay_notifications (id, barangay, title, message, severity, sent_by, flood_zone_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    [createdNotification.id, createdNotification.barangay, createdNotification.title, createdNotification.message, createdNotification.severity, createdNotification.sent_by, createdNotification.flood_zone_id, ts]
                );
            } else {
                const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                if (!db.barangay_notifications) db.barangay_notifications = [];
                db.barangay_notifications.unshift(createdNotification);
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
            io.to(`barangay:${normalizeBrgyKey(updatedZone.barangay)}`).emit('barangay-community-notification', createdNotification);
        }

        const dbState = await getDBState();
        io.emit('flood-zone-updated', {
            floodZone: updatedZone,
            flood_zones: dbState.flood_zones || []
        });
        io.emit('init-state', dbState);

        res.json({ success: true, floodZone: updatedZone, floodReport: updatedZone, notification: createdNotification });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// 5B. MDRRMO: Verify, Reject, Update Status & Assign Responder to Barangay Assistance Request
app.put('/api/mdrrmo/assistance-requests/:id', verifyAdminMiddleware(['mdrrmo_admin']), async (req, res) => {
    try {
        const reqId = req.params.id;
        const { status, assigned_responder } = req.body;
        const ts = Date.now();
        const mdrrmoAdminName = req.admin.name || 'MDRRMO Command Center';

        let updatedReq = null;
        if (useMySQL && pool) {
            const [rows] = await pool.query("SELECT * FROM barangay_assistance_requests WHERE id = ?", [reqId]);
            if (rows.length === 0) return res.status(404).json({ success: false, error: "Assistance request not found." });
            const current = rows[0];
            const nextStatus = status || current.status;
            const nextResponder = assigned_responder !== undefined ? assigned_responder : current.assigned_responder;

            await pool.query(
                "UPDATE barangay_assistance_requests SET status = ?, assigned_responder = ?, verified_by = ?, updated_at = ? WHERE id = ?",
                [nextStatus, nextResponder, mdrrmoAdminName, ts, reqId]
            );
            if (current.incident_id) {
                const incStatus = nextStatus.toLowerCase() === 'resolved' ? 'resolved' : (nextStatus.toLowerCase() === 'rejected' ? 'cancelled' : (nextResponder ? 'dispatching' : 'pending'));
                await pool.query("UPDATE incidents SET status = ?, assignedUnit = ? WHERE id = ?", [incStatus, nextResponder || null, current.incident_id]);
            }
            const [updatedRows] = await pool.query("SELECT * FROM barangay_assistance_requests WHERE id = ?", [reqId]);
            updatedReq = updatedRows[0];
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const r = (db.barangay_assistance_requests || []).find(x => x.id === reqId);
            if (!r) return res.status(404).json({ success: false, error: "Assistance request not found." });
            if (status) r.status = status;
            if (assigned_responder !== undefined) r.assigned_responder = assigned_responder;
            r.verified_by = mdrrmoAdminName;
            r.updated_at = ts;
            if (r.incident_id && Array.isArray(db.incidents)) {
                const inc = db.incidents.find(i => i.id === r.incident_id);
                if (inc) {
                    const stLow = String(r.status || '').toLowerCase();
                    inc.status = stLow === 'resolved' ? 'resolved' : (stLow === 'rejected' ? 'cancelled' : (r.assigned_responder ? 'dispatching' : 'pending'));
                    if (assigned_responder !== undefined) inc.assignedUnit = assigned_responder;
                }
            }
            updatedReq = r;
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        const dbState = await getDBState();
        io.emit('barangay-assistance-request-updated', updatedReq);
        io.emit('init-state', dbState);

        res.json({ success: true, request: updatedReq });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// 5C. MDRRMO: Send Community Notification Scoped strictly to Affected Barangay
app.post('/api/mdrrmo/community-notifications', verifyAdminMiddleware(['mdrrmo_admin']), async (req, res) => {
    try {
        const { barangay, title, message, severity, flood_zone_id } = req.body;
        if (!barangay || !message) {
            return res.status(400).json({ success: false, error: "Target barangay and notification message are required." });
        }

        const resolvedBarangay = normalizeBarangayName(barangay) || barangay;
        const ts = Date.now();
        const notif = {
            id: `BN-${ts}`,
            barangay: resolvedBarangay,
            title: (title || '').trim() || `⚠️ MDRRMO Community Advisory — Brgy. ${resolvedBarangay}`,
            message: message.trim(),
            severity: severity || 'warning',
            sent_by: req.admin.name || 'MDRRMO Command Center',
            flood_zone_id: flood_zone_id || null,
            created_at: ts
        };

        if (useMySQL && pool) {
            await pool.query(
                "INSERT INTO barangay_notifications (id, barangay, title, message, severity, sent_by, flood_zone_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [notif.id, notif.barangay, notif.title, notif.message, notif.severity, notif.sent_by, notif.flood_zone_id, ts]
            );
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (!db.barangay_notifications) db.barangay_notifications = [];
            db.barangay_notifications.unshift(notif);
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }

        const brgyRoom = `barangay:${normalizeBrgyKey(resolvedBarangay)}`;
        io.to(brgyRoom).emit('barangay-community-notification', notif);

        res.json({ success: true, notification: notif });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Delete / Resolve a Flood Zone
app.delete('/api/barangay/flood-alert/:id', async (req, res) => {
    try {
        const zoneId = req.params.id;
        if (useMySQL && pool) {
            await pool.query("UPDATE flood_zones SET status = 'Resolved', updated_at = ? WHERE id = ?", [Date.now(), zoneId]);
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            if (Array.isArray(db.flood_zones)) {
                db.flood_zones = db.flood_zones.filter(z => z.id !== zoneId);
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
            }
        }
        const dbState = await getDBState();
        io.emit('flood-zone-updated', {
            deletedId: zoneId,
            flood_zones: dbState.flood_zones || []
        });
        io.emit('init-state', dbState);
        res.json({ success: true, id: zoneId });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// --- MESSAGE ENDPOINTS (HYBRID MYSQL & FALLBACK) ---
app.get('/api/incidents/:id/messages', async (req, res) => {
    try {
        const incidentId = req.params.id;
        let rows = [];

        if (useMySQL && pool) {
            const [dbRows] = await pool.query(`
                SELECT m.*, u.profile_image as sender_profile_image, u.gender as sender_gender
                FROM messages m
                LEFT JOIN users u ON BINARY m.sender_id = BINARY CAST(u.id AS CHAR)
                WHERE m.incident_id = ?
                ORDER BY m.timestamp ASC
            `, [incidentId]);
            rows = dbRows || [];

            // Ensure the initial Selected Emergency category is present in messages so all devices see it
            const [incRows] = await pool.query("SELECT id, category, reporterId, createdAt FROM incidents WHERE id = ?", [incidentId]);
            if (incRows.length > 0 && incRows[0].category && incRows[0].category !== 'draft') {
                const catUpper = incRows[0].category.toUpperCase();
                const hasCatMsg = rows.some(m => {
                    const c = (m.message_content || '').toUpperCase();
                    return c.includes(`SELECTED EMERGENCY: ${catUpper}`) || c.includes(`SELECTED CATEGORY: ${catUpper}`);
                });
                if (!hasCatMsg) {
                    let repProfile = null;
                    let repGender = null;
                    if (incRows[0].reporterId) {
                        const [userRows] = await pool.query("SELECT profile_image, gender FROM users WHERE id = ?", [incRows[0].reporterId]);
                        if (userRows && userRows.length > 0) {
                            repProfile = userRows[0].profile_image;
                            repGender = userRows[0].gender;
                        }
                    }
                    const rawCreated = incRows[0].createdAt;
                    const incTs = isNaN(Number(rawCreated)) ? (Date.parse(rawCreated) || Date.now()) : Number(rawCreated);
                    const catMsg = {
                        id: `cat-${incRows[0].id}`,
                        incident_id: incRows[0].id,
                        sender_id: incRows[0].reporterId ? String(incRows[0].reporterId) : '0',
                        sender_role: 'Citizen App',
                        message_type: 'text',
                        message_content: `Selected Emergency: ${catUpper}`,
                        media_url: null,
                        timestamp: incTs,
                        sender_profile_image: repProfile,
                        sender_gender: repGender,
                        client_message_id: null
                    };
                    rows.unshift(catMsg);
                    rows.sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
                }
            }
        } else {
            // Local JSON DB fallback
            const dbState = await getDBState();
            const allMsgs = dbState.messages || [];
            rows = allMsgs.filter(m => String(m.incident_id) === String(incidentId));
            
            const inc = (dbState.incidents || []).find(i => String(i.id) === String(incidentId));
            if (inc && inc.category && inc.category !== 'draft') {
                const catUpper = inc.category.toUpperCase();
                const hasCatMsg = rows.some(m => {
                    const c = (m.message_content || '').toUpperCase();
                    return c.includes(`SELECTED EMERGENCY: ${catUpper}`) || c.includes(`SELECTED CATEGORY: ${catUpper}`);
                });
                if (!hasCatMsg) {
                    let repProfile = null;
                    let repGender = null;
                    if (inc.reporterId && dbState.users) {
                        const u = dbState.users.find(usr => String(usr.id) === String(inc.reporterId));
                        if (u) {
                            repProfile = u.profile_image || null;
                            repGender = u.gender || null;
                        }
                    }
                    const rawCreated = inc.createdAt;
                    const incTs = isNaN(Number(rawCreated)) ? (Date.parse(rawCreated) || Date.now()) : Number(rawCreated);
                    const catMsg = {
                        id: `cat-${inc.id}`,
                        incident_id: inc.id,
                        sender_id: inc.reporterId ? String(inc.reporterId) : '0',
                        sender_role: 'Citizen App',
                        message_type: 'text',
                        message_content: `Selected Emergency: ${catUpper}`,
                        media_url: null,
                        timestamp: incTs,
                        sender_profile_image: repProfile,
                        sender_gender: repGender,
                        client_message_id: null
                    };
                    rows.unshift(catMsg);
                }
            }
            rows.sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
        }

        res.json({ success: true, messages: rows });
    } catch(e) {
        console.error("Fetch messages error:", e);
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/incidents/:id/messages', (req, res, next) => {
    uploadChatMedia.single('media')(req, res, (err) => {
        if (err) {
            console.error("Chat media upload error:", err.message);
            return res.status(400).json({ success: false, error: err.message || "Failed to upload media file" });
        }
        next();
    });
}, async (req, res) => {
    try {
        const { senderId, senderRole, messageType, messageContent, clientMessageId } = req.body;
        if (!senderRole || senderRole === 'Citizen App') {
            const access = await checkCitizenIdVerificationAccess(req, senderId);
            if (!access.allowed) {
                return res.status(403).json({
                    success: false,
                    status: access.status,
                    error: access.error
                });
            }
        }
        const incidentId = req.params.id;
        
        let mediaUrl = req.body.mediaUrl || req.body.media_url || null;
        let finalContent = messageContent || "";
        if (req.file) {
            mediaUrl = `/uploads/chat/${req.file.filename}`;
            if (messageType === 'image') {
                const proofMetadata = await getMediaMetadataMarkdown(req.file.path);
                if (finalContent) {
                    finalContent += proofMetadata;
                } else {
                    finalContent = proofMetadata.trimStart();
                }
            }
        }
        
        const timestamp = Date.now();
        let messageId = null;
        let userProfile = null;
        let userGender = null;

        if (useMySQL && pool) {
            // Check idempotency if clientMessageId is provided
            if (clientMessageId) {
                const [existing] = await pool.query(
                    "SELECT m.*, u.profile_image as sender_profile_image, u.gender as sender_gender FROM messages m LEFT JOIN users u ON BINARY m.sender_id = BINARY CAST(u.id AS CHAR) WHERE m.incident_id = ? AND m.client_message_id = ?",
                    [incidentId, clientMessageId]
                );
                if (existing && existing.length > 0) {
                    return res.json({ success: true, message: existing[0], duplicate: true });
                }
            }

            const [result] = await pool.query(
                "INSERT INTO messages (incident_id, sender_id, sender_role, message_type, message_content, media_url, client_message_id, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [incidentId, senderId || '0', senderRole || 'Citizen App', messageType || 'text', finalContent || null, mediaUrl, clientMessageId || null, timestamp]
            );
            messageId = result.insertId;

            if (senderRole !== 'Command Center' && !String(senderRole).startsWith('Barangay') && senderId !== 'ADMIN') {
                const [userRows] = await pool.query("SELECT profile_image, gender FROM users WHERE id = ?", [senderId]);
                if (userRows && userRows.length > 0) {
                    userProfile = userRows[0].profile_image;
                    userGender = userRows[0].gender;
                }
            }

            // Update has_sent_messages flag if this is the first message
            await pool.query("UPDATE incidents SET has_sent_messages = 1 WHERE id = ?", [incidentId]);
        } else {
            // Local JSON DB fallback
            const dbState = await getDBState();
            dbState.messages = dbState.messages || [];

            // Check idempotency if clientMessageId is provided
            if (clientMessageId) {
                const existing = dbState.messages.find(m => String(m.incident_id) === String(incidentId) && m.client_message_id === clientMessageId);
                if (existing) {
                    return res.json({ success: true, message: existing, duplicate: true });
                }
            }

            messageId = Date.now();
            if (senderId && dbState.users) {
                const u = dbState.users.find(usr => String(usr.id) === String(senderId));
                if (u) {
                    userProfile = u.profile_image || null;
                    userGender = u.gender || null;
                }
            }

            const msgObj = {
                id: messageId,
                incident_id: incidentId,
                sender_id: senderId || '0',
                sender_role: senderRole || 'Citizen App',
                message_type: messageType || 'text',
                message_content: finalContent || null,
                media_url: mediaUrl,
                client_message_id: clientMessageId || null,
                timestamp: timestamp,
                sender_profile_image: userProfile,
                sender_gender: userGender
            };
            dbState.messages.push(msgObj);
            
            const inc = (dbState.incidents || []).find(i => String(i.id) === String(incidentId));
            if (inc) inc.has_sent_messages = true;
            await saveDBState(dbState);
        }

        const newMessage = {
            id: messageId,
            incident_id: incidentId,
            sender_id: senderId,
            sender_role: senderRole || 'Citizen App',
            message_type: messageType || 'text',
            message_content: finalContent || null,
            media_url: mediaUrl,
            timestamp: timestamp,
            sender_profile_image: userProfile,
            sender_gender: userGender,
            client_message_id: clientMessageId || null
        };
        
        // Broadcast the new message via WebSocket to all clients in real time
        io.emit('chat-message-receive', newMessage);
        
        res.json({ success: true, message: newMessage });
    } catch(e) {
        console.error("Save message error:", e);
        res.status(500).json({ error: e.message });
    }
});
// -----------------------------

async function releaseVehiclesForIncident(incidentId, vehicleRef = null, actorName = 'System', remarks = 'Incident closed/resolved — vehicle returned to Available') {
    const ts = Date.now();
    const released = [];
    const matchesRef = (v) => {
        if (!v) return false;
        if (incidentId && v.current_incident_id && String(v.current_incident_id) === String(incidentId)) return true;
        if (vehicleRef) {
            const refStr = String(vehicleRef).trim();
            if (String(v.id) === refStr) return true;
            if (v.name && (refStr === String(v.name) || refStr.startsWith(`${v.name} (`))) return true;
        }
        return false;
    };

    if (useMySQL && pool) {
        const [rows] = await pool.query("SELECT * FROM rescue_vehicles WHERE is_active = 1 OR is_active IS NULL");
        const toRelease = rows.map(normalizeVehicleRecord).filter(v => matchesRef(v) && (v.status !== 'Available' || v.current_incident_id));
        for (const v of toRelease) {
            await pool.query(
                "UPDATE rescue_vehicles SET status = 'Available', current_incident_id = NULL, updated_at = ? WHERE id = ?",
                [ts, v.id]
            );
            await recordVehicleAssignmentEvent({
                vehicle_id: v.id,
                vehicle_name: v.name,
                plate_number: v.plate_number,
                barangay: v.barangay,
                incident_id: incidentId || v.current_incident_id || null,
                action: 'Returned',
                previous_status: v.status,
                new_status: 'Available',
                assigned_by: actorName,
                remarks
            });
            released.push(v);
        }
    } else {
        const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
        let changed = false;
        for (const rawV of (db.rescue_vehicles || [])) {
            const v = normalizeVehicleRecord(rawV);
            if (matchesRef(v) && (v.status !== 'Available' || rawV.current_incident_id)) {
                const prevStatus = v.status;
                rawV.status = 'Available';
                rawV.current_incident_id = null;
                rawV.updated_at = ts;
                changed = true;
                released.push(v);
                await recordVehicleAssignmentEvent({
                    vehicle_id: v.id,
                    vehicle_name: v.name,
                    plate_number: v.plate_number,
                    barangay: v.barangay,
                    incident_id: incidentId || v.current_incident_id || null,
                    action: 'Returned',
                    previous_status: prevStatus,
                    new_status: 'Available',
                    assigned_by: actorName,
                    remarks
                });
            }
        }
        if (changed) {
            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
        }
    }
    return released;
}

app.put('/api/incidents/:id', async (req, res) => {
    try {
        const { status, assignedUnit, assignedVehicle, assignedVehicleId, assignedResponders, resolutionDate, notes, responseProgress } = req.body;
        const actorName = req.body.updatedBy || 'Barangay Official';
        const normStatus = String(status || '').trim().toLowerCase();
        const isTerminalStatus = ['resolved', 'cancelled', 'canceled', 'closed'].includes(normStatus);

        if (useMySQL) {
            const [oldIncRows] = await pool.query("SELECT * FROM incidents WHERE id=?", [req.params.id]);
            if (oldIncRows.length === 0) {
                return res.status(404).json({ error: "Incident not found" });
            }
            const oldInc = oldIncRows[0];
            const oldUnit = oldInc.assignedUnit;
            const oldVehicle = oldInc.assignedVehicle;
            
            const finalStatus = status !== undefined ? status : oldInc.status;
            const finalAssignedUnit = assignedUnit !== undefined ? assignedUnit : oldUnit;
            const finalAssignedVehicle = assignedVehicle !== undefined ? assignedVehicle : oldVehicle;
            const finalAssignedResponders = assignedResponders !== undefined ? assignedResponders : oldInc.assignedResponders;
            const finalResolutionDate = resolutionDate !== undefined ? resolutionDate : oldInc.resolutionDate;
            const finalNotes = notes !== undefined ? notes : oldInc.notes;
            const finalResponseProgress = responseProgress !== undefined ? (responseProgress || null) : oldInc.responseProgress;

            await pool.query("UPDATE incidents SET status=?, assignedUnit=?, assignedVehicle=?, assignedResponders=?, resolutionDate=?, notes=?, responseProgress=? WHERE id=?", 
                [finalStatus, finalAssignedUnit, finalAssignedVehicle, finalAssignedResponders, finalResolutionDate, finalNotes, finalResponseProgress, req.params.id]);
            
            if (finalStatus !== oldInc.status) {
                await recordIncidentEvent(req.params.id, req.params.id, `Status updated to ${finalStatus}`, oldInc.status, finalStatus, actorName);
            }
            
            if (oldUnit && oldUnit !== finalAssignedUnit) {
                await pool.query("UPDATE responders SET status='available', lat = COALESCE(base_lat, lat), lng = COALESCE(base_lng, lng) WHERE id=?", [oldUnit]);
            }

            let vehiclesChanged = false;
            if (isTerminalStatus) {
                const released = await releaseVehiclesForIncident(req.params.id, finalAssignedVehicle || oldVehicle, actorName, `Incident ${finalStatus} — vehicle automatically returned to Available`);
                if (released.length > 0) vehiclesChanged = true;
                if (finalAssignedUnit) await pool.query("UPDATE responders SET status='available', lat = COALESCE(base_lat, lat), lng = COALESCE(base_lng, lng) WHERE id=?", [finalAssignedUnit]);
            } else {
                if (oldVehicle && oldVehicle !== finalAssignedVehicle) {
                    const released = await releaseVehiclesForIncident(req.params.id, oldVehicle, actorName, 'Vehicle unassigned from incident');
                    if (released.length > 0) vehiclesChanged = true;
                }
                if (finalAssignedUnit) await pool.query("UPDATE responders SET status='busy' WHERE id=?", [finalAssignedUnit]);
                if (finalAssignedVehicle || assignedVehicleId) {
                    if (assignedVehicleId) {
                        await pool.query("UPDATE rescue_vehicles SET status='On Duty', current_incident_id=? WHERE id=?", [req.params.id, Number(assignedVehicleId)]);
                        vehiclesChanged = true;
                    } else {
                        await pool.query("UPDATE rescue_vehicles SET status='On Duty', current_incident_id=? WHERE id=? OR name=?", [req.params.id, finalAssignedVehicle, finalAssignedVehicle]);
                        vehiclesChanged = true;
                    }
                }
            }
            
            const dbState = await getDBState();
            io.emit('init-state', dbState);
            if (vehiclesChanged) {
                io.emit('vehicle_updated', dbState.rescue_vehicles);
                io.emit('rescue-vehicles-updated', {
                    action: isTerminalStatus ? 'returned' : 'updated',
                    rescue_vehicles: dbState.rescue_vehicles,
                    rescue_vehicle_assignments: dbState.rescue_vehicle_assignments
                });
            }
            const updated = dbState.incidents.find(i => i.id === req.params.id);
            if (updated) {
                io.emit('incident_status_changed', updated);
                io.emit('incident-updated', updated);
            }
            res.json({ success: true });
        } else {
            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
            const incident = db.incidents.find(i => i.id === req.params.id);
            if (incident) {
                const oldUnit = incident.assignedUnit;
                const oldVehicle = incident.assignedVehicle;
                
                incident.status = status;
                if (assignedUnit !== undefined) incident.assignedUnit = assignedUnit;
                if (assignedVehicle !== undefined) incident.assignedVehicle = assignedVehicle;
                if (assignedResponders !== undefined) incident.assignedResponders = assignedResponders;
                if (resolutionDate !== undefined) incident.resolutionDate = resolutionDate;
                if (notes !== undefined) incident.notes = notes;
                if (responseProgress !== undefined) incident.responseProgress = responseProgress || null;
                
                if (oldUnit && oldUnit !== assignedUnit) {
                    const r = db.responders.find(r => r.id === oldUnit);
                    if (r) {
                        r.status = 'available';
                        r.lat = r.base_lat !== undefined ? r.base_lat : r.lat;
                        r.lng = r.base_lng !== undefined ? r.base_lng : r.lng;
                    }
                }
                if (isTerminalStatus) {
                    if (incident.assignedUnit) {
                        const r = db.responders.find(r => r.id === incident.assignedUnit);
                        if (r) {
                            r.status = 'available';
                            r.lat = r.base_lat !== undefined ? r.base_lat : r.lat;
                            r.lng = r.base_lng !== undefined ? r.base_lng : r.lng;
                        }
                    }
                } else {
                    if (incident.assignedUnit) {
                        const r = db.responders.find(r => r.id === incident.assignedUnit);
                        if (r) r.status = 'busy';
                    }
                }
                
                fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));

                let vehiclesChanged = false;
                if (isTerminalStatus) {
                    const released = await releaseVehiclesForIncident(req.params.id, incident.assignedVehicle || oldVehicle, actorName, `Incident ${status} — vehicle automatically returned to Available`);
                    if (released.length > 0) vehiclesChanged = true;
                } else if (oldVehicle && oldVehicle !== assignedVehicle) {
                    const released = await releaseVehiclesForIncident(req.params.id, oldVehicle, actorName, 'Vehicle unassigned from incident');
                    if (released.length > 0) vehiclesChanged = true;
                }

                const freshState = await getDBState();
                io.emit('init-state', freshState);
                if (vehiclesChanged) {
                    io.emit('vehicle_updated', freshState.rescue_vehicles);
                    io.emit('rescue-vehicles-updated', {
                        action: isTerminalStatus ? 'returned' : 'updated',
                        rescue_vehicles: freshState.rescue_vehicles,
                        rescue_vehicle_assignments: freshState.rescue_vehicle_assignments
                    });
                }
                io.emit('incident_status_changed', incident);
                io.emit('incident-updated', incident);
                res.json({ success: true });
            } else {
                res.status(404).json({ error: "Incident not found" });
            }
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/incidents/:id/cancel', async (req, res) => {
    try {
        const { phone, userId, passcode } = req.body;
        const incidentId = req.params.id;
        
        if (!phone && !userId) return res.status(400).json({ error: "User ID or Phone number is required." });
        
        if (useMySQL) {
            const [rows] = await pool.query("SELECT * FROM incidents WHERE id=?", [incidentId]);
            if (rows.length === 0) {
                return res.json({ success: true, message: "Unsubmitted incident closed." });
            }
            const incident = rows[0];
            
            if (incident.status === 'cancelled' || incident.status === 'resolved' || incident.status === 'closed') {
                return res.status(400).json({ success: false, error: `Incident is already ${incident.status}. Cannot cancel.` });
            }
            
            let users;
            if (userId) {
                [users] = await pool.query("SELECT * FROM users WHERE id=?", [userId]);
            } else {
                [users] = await pool.query("SELECT * FROM users WHERE phone=?", [phone]);
            }
            
            if (users.length === 0) {
                return res.status(404).json({ error: "User not found." });
            }
            const user = users[0];
            
            // CASE B logic
            const hasInteraction = incident.has_sent_messages || (incident.status !== 'draft' && incident.status !== 'pending');
            
            if (hasInteraction && user.passcode) {
                if (passcode === undefined || !passcode) {
                    return res.status(401).json({ 
                        success: false, 
                        passcodeRequired: true, 
                        error: "This incident has active interactions. Passcode required to cancel." 
                    });
                }
                const isMatch = await bcrypt.compare(passcode, user.passcode);
                if (!isMatch) {
                    return res.status(400).json({ success: false, error: "Incorrect passcode. Please try again.", passcodeRequired: true });
                }
            }
            
            // Cancel it
            await pool.query("UPDATE incidents SET status='cancelled' WHERE id=?", [incidentId]);
            
            const releasedVehicles = await releaseVehiclesForIncident(incidentId, incident.assignedVehicle, 'Citizen App', 'Incident cancelled by citizen — vehicle returned to Available');
            if (incident.assignedUnit) {
                await pool.query("UPDATE responders SET status='available' WHERE id=?", [incident.assignedUnit]);
            }
            
            await logActivity(user.id, `Citizen ${phone} manually cancelled incident.`, req);
            
            await recordIncidentEvent(incidentId, incidentId, 'Cancelled', incident.status, 'cancelled', 'Citizen App');

            const dbState = await getDBState();
            io.emit('init-state', dbState);
            if (releasedVehicles.length > 0) {
                io.emit('vehicle_updated', dbState.rescue_vehicles);
                io.emit('rescue-vehicles-updated', {
                    action: 'returned',
                    rescue_vehicles: dbState.rescue_vehicles,
                    rescue_vehicle_assignments: dbState.rescue_vehicle_assignments
                });
            }
            const updated = dbState.incidents.find(i => i.id === incidentId);
            if (updated) {
                io.emit('incident_status_changed', updated);
                io.emit('incident-updated', updated);
            }
            return res.json({ success: true, message: "Incident cancelled successfully." });
        } else {
            // JSON fallback logic
            const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
            const idx = data.incidents.findIndex(i => i.id === incidentId);
            if (idx === -1) {
                return res.json({ success: true, message: "Unsubmitted incident closed." });
            }
            const incident = data.incidents[idx];
            
            if (incident.status === 'cancelled' || incident.status === 'resolved' || incident.status === 'closed') {
                return res.status(400).json({ success: false, error: `Incident is already ${incident.status}. Cannot cancel.` });
            }
            
            let user;
            if (userId) {
                user = data.users.find(u => u.id === userId);
            } else {
                user = data.users.find(u => u.phone === phone);
            }
            if (!user) return res.status(404).json({ error: "User not found." });
            
            const hasInteraction = incident.has_sent_messages || (incident.status !== 'draft' && incident.status !== 'pending');
            if (hasInteraction && user.passcode) {
                if (passcode === undefined || !passcode) {
                    return res.status(401).json({ 
                        success: false, 
                        passcodeRequired: true, 
                        error: "This incident has active interactions. Passcode required to cancel." 
                    });
                }
                const isMatch = await bcrypt.compare(passcode, user.passcode);
                if (!isMatch) {
                    return res.status(400).json({ success: false, error: "Incorrect passcode. Please try again.", passcodeRequired: true });
                }
            }
            
            data.incidents[idx].status = 'cancelled';
            const inc = data.incidents[idx];
            
            if (inc.assignedVehicle) {
                const v = data.rescue_vehicles.find(vh => vh.id === inc.assignedVehicle || vh.name === inc.assignedVehicle);
                if (v) v.status = 'Available';
            }
            if (inc.assignedUnit) {
                const r = data.responders.find(rp => rp.id === inc.assignedUnit);
                if (r) r.status = 'available';
            }
            
            fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
            
            io.emit('init-state', data);
            io.emit('incident_status_changed', inc);
            io.emit('incident-updated', inc);
            return res.json({ success: true, message: "Incident cancelled successfully." });
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});



function normalizeIncidentCategoryKey(inc) {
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

app.get('/api/admin/stats', async (req, res) => {
    try {
        const categoryCounts = {
            medical: 0,
            fire: 0,
            police: 0,
            barangay: 0,
            roadcrash: 0,
            report: 0
        };

        if (useMySQL) {
            const [[{ totalUsers }]] = await pool.query("SELECT COUNT(*) AS totalUsers FROM users WHERE type='citizen'");
            const [[{ totalResponders }]] = await pool.query("SELECT COUNT(*) AS totalResponders FROM responders");
            const [[{ activeResponders }]] = await pool.query("SELECT COUNT(*) AS activeResponders FROM responders WHERE status='available'");
            const [[{ totalSOS }]] = await pool.query("SELECT COUNT(*) AS totalSOS FROM incidents WHERE status IS NULL OR LOWER(status) != 'draft'");
            const [[{ activeIncidents }]] = await pool.query("SELECT COUNT(*) AS activeIncidents FROM incidents WHERE status IS NULL OR LOWER(status) NOT IN ('resolved', 'cancelled', 'closed', 'draft')");
            const [[{ dispatchingIncidents }]] = await pool.query("SELECT COUNT(*) AS dispatchingIncidents FROM incidents WHERE LOWER(status)='dispatching'");
            const [[{ resolvedIncidents }]] = await pool.query("SELECT COUNT(*) AS resolvedIncidents FROM incidents WHERE LOWER(status) IN ('resolved', 'closed')");
            const [[{ cancelledIncidents }]] = await pool.query("SELECT COUNT(*) AS cancelledIncidents FROM incidents WHERE LOWER(status)='cancelled'");

            const [incidentRows] = await pool.query("SELECT category, status FROM incidents");
            incidentRows.forEach(inc => {
                const catKey = normalizeIncidentCategoryKey(inc);
                if (catKey && categoryCounts[catKey] !== undefined) {
                    categoryCounts[catKey]++;
                }
            });

            return res.json({
                success: true,
                stats: {
                    totalUsers,
                    totalResponders,
                    activeResponders,
                    totalSOS,
                    activeIncidents,
                    dispatchingIncidents,
                    resolvedIncidents,
                    cancelledIncidents,
                    categoryCounts
                }
            });
        } else {
            const state = await getDBState();
            const users = state.users || [];
            const responders = state.responders || [];
            const incidents = state.incidents || [];

            const totalUsers = users.filter(u => (u.type || '').toLowerCase() === 'citizen' || (u.role || '').toUpperCase() === 'CITIZEN' || (!u.type && !u.role)).length;
            const totalResponders = responders.length;
            const activeResponders = responders.filter(r => (r.status || '').toLowerCase() === 'available').length;

            const nonDraftIncidents = incidents.filter(i => (i.status || '').toLowerCase() !== 'draft');
            const totalSOS = nonDraftIncidents.length;
            const activeIncidents = nonDraftIncidents.filter(i => !['resolved', 'cancelled', 'closed', 'draft'].includes((i.status || '').toLowerCase())).length;
            const dispatchingIncidents = nonDraftIncidents.filter(i => (i.status || '').toLowerCase() === 'dispatching').length;
            const resolvedIncidents = nonDraftIncidents.filter(i => ['resolved', 'closed'].includes((i.status || '').toLowerCase())).length;
            const cancelledIncidents = nonDraftIncidents.filter(i => (i.status || '').toLowerCase() === 'cancelled').length;

            incidents.forEach(inc => {
                const catKey = normalizeIncidentCategoryKey(inc);
                if (catKey && categoryCounts[catKey] !== undefined) {
                    categoryCounts[catKey]++;
                }
            });

            return res.json({
                success: true,
                stats: {
                    totalUsers,
                    totalResponders,
                    activeResponders,
                    totalSOS,
                    activeIncidents,
                    dispatchingIncidents,
                    resolvedIncidents,
                    cancelledIncidents,
                    categoryCounts
                }
            });
        }
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/feedbacks', async (req, res) => {
    try {
        if (!useMySQL) return res.status(500).json({ error: "MySQL required." });
        const query = `
            SELECT f.*, u.name as user_name, u.email as user_email 
            FROM feedbacks f 
            LEFT JOIN users u ON f.user_id = u.id 
            ORDER BY f.created_at DESC
        `;
        const [feedbacks] = await pool.query(query);
        res.json({ success: true, feedbacks });
    } catch(e) {
        res.status(500).json({ error: e.message });
    }
});

async function generateUniqueTicketNumber() {
    const year = new Date().getFullYear().toString().slice(-2);
    while (true) {
        const randomCode = Math.floor(100000 + Math.random() * 900000);
        const candidate = `ALERTOPOZ-${year}-${randomCode}`;
        
        const state = await getDBState();
        const exists = (state.incidents || []).find(i => i.id === candidate);
        if (!exists) {
            return candidate;
        }
    }
}

// 4. Socket.io Event Handling
io.on('connection', async (socket) => {
    console.log(`WebSocket Client Connected: ${socket.id}`);

    // Authenticate admin socket session into role & barangay rooms and deliver pending offline button events
    socket.on('register-admin-session', async (payload, callback) => {
        try {
            const token = payload && payload.token;
            if (!token) return;
            const decoded = jwtLib.verify(token, ADMIN_JWT_SECRET);
            if (!decoded || !decoded.type) return;

            socket.adminUser = decoded;
            socket.join(`role:${decoded.type}`);

            if (decoded.type === 'barangay_admin' && decoded.barangay) {
                const brgyKey = normalizeBrgyKey(decoded.barangay);
                const brgyRoom = `barangay:${brgyKey}`;
                socket.join(brgyRoom);

                // Deliver at most ONE queued offline button event for this barangay (only if modal is not already open)
                if (!hasActiveBarangayModalLock(brgyKey)) {
                    const state = await getDBState();
                    const pendingList = (state.hardware_button_events || []).filter(
                        e => normalizeBrgyKey(e.barangay) === brgyKey && e.status === 'pending'
                    );
                    const pendingEv = pendingList[0] || null;
                    if (pendingEv) {
                        const now = Date.now();
                        pendingEv.status = 'delivered';
                        pendingEv.updated_at = now;
                        if (useMySQL && pool) {
                            await pool.query("UPDATE hardware_button_events SET status = 'delivered', updated_at = ? WHERE id = ?", [now, pendingEv.id]);
                            const olderIds = pendingList.slice(1).map(x => x.id);
                            if (olderIds.length > 0) {
                                await pool.query(
                                    `UPDATE hardware_button_events SET status = 'dismissed', updated_at = ? WHERE id IN (${olderIds.map(() => '?').join(',')})`,
                                    [now, ...olderIds]
                                );
                            }
                        } else {
                            const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                            (db.hardware_button_events || []).forEach(x => {
                                if (x.id === pendingEv.id) {
                                    x.status = 'delivered';
                                    x.updated_at = now;
                                } else if (normalizeBrgyKey(x.barangay) === brgyKey && x.status === 'pending') {
                                    x.status = 'dismissed';
                                    x.updated_at = now;
                                }
                            });
                            fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
                        }
                        socket.emit('barangay-hardware-button-pressed', pendingEv);
                    }
                }
            }

            if (typeof callback === 'function') {
                callback({ success: true, role: decoded.type, barangay: decoded.barangay || null });
            }
        } catch (err) {
            if (typeof callback === 'function') {
                callback({ success: false, error: err.message });
            }
        }
    });

    // Track Barangay Emergency Report modal open/closed state to block spam hardware triggers while modal is open
    socket.on('barangay-emergency-modal-state', (payload) => {
        if (!socket.adminUser || socket.adminUser.type !== 'barangay_admin' || !socket.adminUser.barangay) return;
        const brgyKey = normalizeBrgyKey(socket.adminUser.barangay);
        const isOpen = Boolean(payload && payload.open);
        setBarangayModalLock(brgyKey, socket.id, isOpen);
    });

    socket.on('register-citizen-barangay', (payload) => {
        const brgy = payload && payload.barangay;
        if (brgy) {
            const brgyKey = normalizeBrgyKey(brgy);
            if (brgyKey) {
                socket.join(`barangay:${brgyKey}`);
            }
        }
    });
    
    // Send hydrated DB state upon socket connection
    try {
        const dbState = await getDBState();
        socket.emit('init-state', dbState);
    } catch (e) {
        console.error("Socket initial sync state error:", e);
    }

    // Citizen SOS dispatch & chat
    socket.on('citizen-sos-report', async (report, callback) => {
        try {
            if (report && report.reporterId) {
                const access = await checkCitizenIdVerificationAccess(null, report.reporterId);
                if (!access.allowed) {
                    if (typeof callback === 'function') {
                        return callback({ success: false, status: access.status, error: access.error });
                    }
                    return;
                }
            }
            let isNewEmergency = false;
            let oldDraftId = null;

            if (!report.id || report.id === 'draft' || report.id.startsWith('DRAFT-')) {
                // BACKEND PROTECTION: Ensure the user does not already have an active emergency
                if (useMySQL && report.reporterId) {
                    const [existing] = await pool.query(
                        "SELECT * FROM incidents WHERE (reporterId = ? OR reporterPhone = ?) AND status NOT IN ('resolved', 'cancelled', 'closed', 'draft')",
                        [report.reporterId, report.reporterPhone || '']
                    );
                    if (existing.length > 0) {
                        if (!report.forceNew) {
                            if (typeof callback === 'function') {
                                return callback({ success: false, error: "Active emergency report already exists.", incident: existing[0] });
                            }
                            return;
                        } else {
                            for (let inc of existing) {
                                if (inc.id !== report.id) {
                                    await pool.query("UPDATE incidents SET status='cancelled' WHERE id=?", [inc.id]);
                                    if (inc.assignedVehicle) {
                                        await pool.query("UPDATE rescue_vehicles SET status='Available' WHERE id=? OR name=?", [inc.assignedVehicle, inc.assignedVehicle]);
                                    }
                                    if (inc.assignedUnit) {
                                        await pool.query("UPDATE responders SET status='available' WHERE id=?", [inc.assignedUnit]);
                                    }
                                }
                            }
                        }
                    }
                } else if (!useMySQL && report.reporterId) {
                    const dbState = await getDBState();
                    const existing = (dbState.incidents || []).filter(i =>
                        (String(i.reporterId) === String(report.reporterId) || (report.reporterPhone && i.reporterPhone === report.reporterPhone)) &&
                        !['resolved', 'cancelled', 'closed', 'draft'].includes((i.status || '').toLowerCase())
                    );
                    if (existing.length > 0) {
                        if (!report.forceNew) {
                            if (typeof callback === 'function') {
                                return callback({ success: false, error: "Active emergency report already exists.", incident: existing[0] });
                            }
                            return;
                        } else {
                            for (let inc of existing) {
                                if (inc.id !== report.id) {
                                    inc.status = 'cancelled';
                                    if (inc.assignedVehicle && db.rescue_vehicles) {
                                        const v = db.rescue_vehicles.find(vh => vh.id === inc.assignedVehicle || vh.name === inc.assignedVehicle);
                                        if (v) v.status = 'Available';
                                    }
                                    if (inc.assignedUnit && db.responders) {
                                        const r = db.responders.find(rsp => rsp.id === inc.assignedUnit);
                                        if (r) r.status = 'available';
                                    }
                                }
                            }
                        }
                    }
                }

                isNewEmergency = true;
                if (report.id && report.id.startsWith('DRAFT-')) {
                    oldDraftId = report.id;
                }
                report.id = await generateUniqueTicketNumber();
            }

            // Fetch previous state to detect if this is an activation
            let previousStatus = null;
            if (!isNewEmergency) {
                if (useMySQL) {
                    const [rows] = await pool.query("SELECT status FROM incidents WHERE id=?", [report.id]);
                    if (rows.length > 0) {
                        previousStatus = rows[0].status;
                    } else {
                        isNewEmergency = true; // Offline mobile app generated this ID
                    }
                } else {
                    const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                    const inc = db.incidents.find(i => i.id === report.id);
                    if (inc) {
                        previousStatus = inc.status;
                    } else {
                        isNewEmergency = true;
                    }
                }
            }

            // Ensure timestamps are BIGINT (epoch ms) to match database schema
            if (typeof report.createdAt === 'string') {
                report.createdAt = new Date(report.createdAt).getTime();
            }
            if (!report.networkReceivedAt) {
                report.networkReceivedAt = Date.now();
            }

            const isActivation = isNewEmergency || (previousStatus && previousStatus.toLowerCase() === 'draft' && report.status.toLowerCase() !== 'draft');

            // This is an update (or new insert) to an existing incident
            await addIncident(report);
            
            // Migrate messages and delete old draft record if one existed
            if (oldDraftId) {
                if (useMySQL && pool) {
                    await pool.query("UPDATE messages SET incident_id = ? WHERE incident_id = ?", [report.id, oldDraftId]);
                    await pool.query("DELETE FROM incidents WHERE id = ?", [oldDraftId]);
                } else {
                    const db = JSON.parse(fs.readFileSync(JSON_DB_FILE, 'utf8'));
                    if (db.messages) {
                        db.messages.forEach(m => {
                            if (String(m.incident_id) === String(oldDraftId)) {
                                m.incident_id = report.id;
                            }
                        });
                    }
                    db.incidents = db.incidents.filter(i => i.id !== oldDraftId);
                    fs.writeFileSync(JSON_DB_FILE, JSON.stringify(db, null, 4));
                }
                io.emit('incident-deleted', { id: oldDraftId });
            }
            
            if (isNewEmergency) {
                io.emit('new-incident-alert', report);
            } else {
                io.emit('incident-updated', report);
            }
            console.log(`SOS Saved: ${report.id}`);
            
            if (isActivation) {
                await recordIncidentEvent(report.id, report.id, 'SOS alert activated', previousStatus, report.status, 'Citizen App');
                io.emit('incident_status_changed', report);
            } else {
                await recordIncidentEvent(report.id, report.id, 'Emergency Details Updated', null, report.status, 'Citizen App');
            }

            // Persist Selected Emergency message in messages table so all devices see it
            if (report.category && report.category.toLowerCase() !== 'draft') {
                const catUpper = report.category.toUpperCase();
                const rawCreated = report.createdAt;
                const incTs = isNaN(Number(rawCreated)) ? (Date.parse(rawCreated) || Date.now()) : Number(rawCreated);
                let repProfile = null;
                let repGender = null;

                if (useMySQL && pool) {
                    try {
                        const [existingCat] = await pool.query(
                            "SELECT id FROM messages WHERE incident_id = ? AND (message_content LIKE 'Selected Emergency:%' OR message_content LIKE 'Selected Category:%')",
                            [report.id]
                        );
                        if (existingCat.length === 0) {
                            if (report.reporterId) {
                                const [userRows] = await pool.query("SELECT profile_image, gender FROM users WHERE id = ?", [report.reporterId]);
                                if (userRows && userRows.length > 0) {
                                    repProfile = userRows[0].profile_image;
                                    repGender = userRows[0].gender;
                                }
                            }
                            const [insResult] = await pool.query(
                                "INSERT INTO messages (incident_id, sender_id, sender_role, message_type, message_content, media_url, timestamp) VALUES (?, ?, 'Citizen App', 'text', ?, NULL, ?)",
                                [report.id, report.reporterId ? String(report.reporterId) : '0', `Selected Emergency: ${catUpper}`, incTs]
                            );
                            io.emit('chat-message-receive', {
                                id: insResult.insertId,
                                incident_id: report.id,
                                sender_id: report.reporterId ? String(report.reporterId) : '0',
                                sender_role: 'Citizen App',
                                message_type: 'text',
                                message_content: `Selected Emergency: ${catUpper}`,
                                media_url: null,
                                timestamp: incTs,
                                sender_profile_image: repProfile,
                                sender_gender: repGender
                            });
                        }
                    } catch (msgErr) {
                        console.error("Failed to insert Selected Emergency message via socket:", msgErr);
                    }
                } else {
                    const dbState = await getDBState();
                    dbState.messages = dbState.messages || [];
                    const hasCat = dbState.messages.some(m => String(m.incident_id) === String(report.id) && (m.message_content || '').toUpperCase().includes(`SELECTED EMERGENCY: ${catUpper}`));
                    if (!hasCat) {
                        const catMsg = {
                            id: `cat-${report.id}-${Date.now()}`,
                            incident_id: report.id,
                            sender_id: report.reporterId ? String(report.reporterId) : '0',
                            sender_role: 'Citizen App',
                            message_type: 'text',
                            message_content: `Selected Emergency: ${catUpper}`,
                            media_url: null,
                            timestamp: incTs,
                            sender_profile_image: null,
                            sender_gender: null
                        };
                        dbState.messages.push(catMsg);
                        await saveDBState(dbState);
                        io.emit('chat-message-receive', catMsg);
                    }
                }
            }

            if (typeof callback === 'function') {
                callback({ success: true, ticketNumber: report.id, incident: report });
            }
        } catch (e) {
            console.error("SOS Socket save error:", e);
            if (typeof callback === 'function') {
                callback({ success: false, error: e.message });
            }
        }
    });

    // Admin / Dispatcher chat message
    socket.on('dispatcher-chat-message', async (data) => {
        try {
            const { incidentId, message, media, senderId, senderRole, clientMessageId } = data;
            const finalSenderId = senderId || 'ADMIN';
            const finalSenderRole = senderRole || 'Command Center';
            const timestamp = Date.now();
            let mediaUrl = null;
            let msgType = 'text';

            if (media) {
                mediaUrl = typeof media === 'string' ? media : (media.url || null);
                msgType = mediaUrl && mediaUrl.match(/\.(mp4|webm|mov|3gp|mkv)$/i) ? 'video' : 'image';
            }

            let insertedId = `disp-${timestamp}`;
            if (useMySQL && pool) {
                if (clientMessageId) {
                    const [existing] = await pool.query(
                        "SELECT m.* FROM messages m WHERE m.incident_id = ? AND m.client_message_id = ?",
                        [incidentId, clientMessageId]
                    );
                    if (existing && existing.length > 0) return;
                }
                const [result] = await pool.query(
                    "INSERT INTO messages (incident_id, sender_id, sender_role, message_type, message_content, media_url, client_message_id, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    [incidentId, finalSenderId, finalSenderRole, msgType, message || (mediaUrl ? `${msgType === 'video' ? 'Video' : 'Image'} Attachment` : null), mediaUrl, clientMessageId || null, timestamp]
                );
                insertedId = result.insertId;
                await pool.query("UPDATE incidents SET has_sent_messages = 1 WHERE id = ?", [incidentId]);
            } else {
                const dbState = await getDBState();
                dbState.messages = dbState.messages || [];
                if (clientMessageId && dbState.messages.some(m => String(m.incident_id) === String(incidentId) && m.client_message_id === clientMessageId)) {
                    return;
                }
                dbState.messages.push({
                    id: insertedId,
                    incident_id: incidentId,
                    sender_id: finalSenderId,
                    sender_role: finalSenderRole,
                    message_type: msgType,
                    message_content: message || null,
                    media_url: mediaUrl,
                    client_message_id: clientMessageId || null,
                    timestamp: timestamp
                });
                const inc = (dbState.incidents || []).find(i => String(i.id) === String(incidentId));
                if (inc) inc.has_sent_messages = true;
                await saveDBState(dbState);
            }

            const newMsg = {
                id: insertedId,
                incident_id: incidentId,
                sender_id: finalSenderId,
                sender_role: finalSenderRole,
                message_type: msgType,
                message_content: message || null,
                media_url: mediaUrl,
                timestamp: timestamp,
                sender_profile_image: null,
                sender_gender: null,
                client_message_id: clientMessageId || null
            };
            io.emit('chat-message-receive', newMsg);
        } catch (e) {
            console.error("Dispatcher chat error:", e);
        }
    });

    // Admin call initiate
    socket.on('admin-call-initiate', (data) => {
        const { incidentId, type } = data;
        io.emit('call-status-updated', { type: type, status: 'ringing', caller: 'Command Center' });
    });

    // Dispatch responder unit
    socket.on('dispatch-responder-unit', async (data) => {
        try {
            const { incidentId, responderId } = data;
            const updates = await updateIncidentAndResponder(incidentId, responderId, 'enroute', 'busy');
            if (updates) {
                io.emit('incident-updated', updates.incident);
                io.emit('responder-updated', updates.responder);
                console.log(`Unit Dispatched: ${responderId} -> ${incidentId}`);
                await recordIncidentEvent(incidentId, incidentId, 'Responder Dispatched', 'pending', 'enroute', 'Command Center');
                await recordIncidentEvent(incidentId, incidentId, 'Responders En Route', 'pending', 'enroute', 'System');
            }
        } catch (e) {
            console.error("Dispatch socket update error:", e);
        }
    });

    // Responder coordinates update
    socket.on('responder-gps-update', async (data) => {
        try {
            const { id, lat, lng } = data;
            await updateResponderGPS(id, lat, lng);
            io.emit('responder-gps-changed', { id, lat, lng });
        } catch (e) {
            console.error("GPS Socket coordinates update error:", e);
        }
    });

    // Resolve incident
    socket.on('resolve-incident-status', async (data) => {
        try {
            const { incidentId, responderId } = data;
            const updates = await updateIncidentAndResponder(incidentId, responderId, 'resolved', 'available');
            if (updates) {
                // Also clear responseProgress and release vehicle
                if (useMySQL) {
                    await pool.query("UPDATE incidents SET responseProgress=NULL WHERE id=?", [incidentId]);
                    const [inc] = await pool.query("SELECT assignedVehicle FROM incidents WHERE id=?", [incidentId]);
                    if (inc[0] && inc[0].assignedVehicle) {
                        await pool.query("UPDATE rescue_vehicles SET status='Available' WHERE id=? OR name=?", [inc[0].assignedVehicle, inc[0].assignedVehicle]);
                        io.emit('vehicle_updated');
                    }
                    // Re-fetch updated incident
                    const [updatedInc] = await pool.query("SELECT * FROM incidents WHERE id=?", [incidentId]);
                    if (updatedInc[0]) updates.incident = updatedInc[0];
                }
                
                io.emit('incident-updated', updates.incident);
                io.emit('responder-updated', updates.responder);
                console.log(`Incident Resolved: ${incidentId}`);
                await recordIncidentEvent(incidentId, incidentId, 'Resolved', 'enroute', 'resolved', 'Command Center');
                await recordIncidentEvent(incidentId, incidentId, 'Closed', 'resolved', 'closed', 'System');
            }
        } catch (e) {
            console.error("Incident resolution socket update error:", e);
        }
    });

    // Global Command Warning Broadcast
    socket.on('broadcast-command-warning', async (broadcast) => {
        try {
            await saveBroadcast(broadcast);
            io.emit('broadcast-advisory', broadcast);
            console.log(`Advisory Broadcast: ${broadcast.title}`);
        } catch (e) {
            console.error("Advisory broadcast Socket save error:", e);
        }
    });

    // Call Status Sync relay (voice/video calls)
    socket.on('citizen-call-status-change', (data) => {
        io.emit('call-status-updated', data);
        console.log(`Call Status Change: ${data.reporter} (${data.type}) is ${data.status}`);
    });

    // Check-in coordinates mapping relay
    socket.on('citizen-checkin-alert', (data) => {
        io.emit('new-checkin-received', data);
        console.log(`Citizen Check-in: ${data.name} at [${data.lat}, ${data.lng}]`);
    });


    socket.on('disconnect', () => {
        releaseSocketModalLocks(socket.id);
        console.log(`WebSocket Client Disconnected: ${socket.id}`);
    });
});

// Boot Database first, then launch Web Server
const PORT = process.env.PORT || 3000;
if (require.main === module) {
    initDatabase().then(() => {
        server.listen(PORT, () => {
            console.log(`ALERTO-POZ server running on port ${PORT}`);
        });
    });
}
module.exports = { app, server, initDatabase };
if (false)
initDatabase().then(() => {
    server.listen(PORT, () => {
        console.log(`ALERTO-POZ server running on port ${PORT}`);
    });
});
