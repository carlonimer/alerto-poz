async function initDatabase(pool) {
    // 1. Users Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            email VARCHAR(100) UNIQUE NULL,
            phone VARCHAR(15) UNIQUE NULL,
            password VARCHAR(255) NOT NULL,
            name VARCHAR(100) NOT NULL,
            type VARCHAR(20) NOT NULL DEFAULT 'citizen',
            active TINYINT NOT NULL DEFAULT 0,
            otp_code VARCHAR(6) NULL,
            otp_expires BIGINT NULL,
            otp_type VARCHAR(15) NULL,
            profile_image LONGTEXT NULL,
            passcode VARCHAR(255) NULL,
            updated_at BIGINT NULL,
            created_at BIGINT NULL,
            barangay VARCHAR(100) NULL,
            first_name VARCHAR(100) NULL,
            middle_name VARCHAR(100) NULL,
            last_name VARCHAR(100) NULL,
            suffix VARCHAR(20) NULL,
            birthdate VARCHAR(20) NULL,
            gender VARCHAR(20) NULL,
            address TEXT NULL,
            unit_id VARCHAR(50) NULL
        );
    `);
    
    // Add columns if they don't exist (for backward compatibility on existing databases)
    const userColumns = [
        "unit_id VARCHAR(50) NULL",
        "profile_image LONGTEXT NULL",
        "passcode VARCHAR(255) NULL",
        "updated_at BIGINT NULL",
        "created_at BIGINT NULL",
        "barangay VARCHAR(100) NULL",
        "first_name VARCHAR(100) NULL",
        "middle_name VARCHAR(100) NULL",
        "last_name VARCHAR(100) NULL",
        "suffix VARCHAR(20) NULL",
        "birthdate VARCHAR(20) NULL",
        "gender VARCHAR(20) NULL",
        "address TEXT NULL",
        "terms_accepted_version VARCHAR(64) NULL",
        "terms_accepted_at BIGINT NULL",
        "privacy_accepted_version VARCHAR(64) NULL",
        "terms_status VARCHAR(20) NULL",
        "id_verification_status VARCHAR(30) DEFAULT 'approved'"
    ];
    for (const col of userColumns) {
        try { await pool.query(`ALTER TABLE users ADD COLUMN ${col}`); } catch(e) {}
    }

    // 1.5 User Agreement Acceptances Table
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

    // 1.6 User ID Verifications Table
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

    // 1.7 Private ID Verification File Storage (Authenticated access only)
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
    try { await pool.query("ALTER TABLE users ADD COLUMN id_verified TINYINT NOT NULL DEFAULT 1"); } catch(e) {}

    // 2. Feedbacks Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS feedbacks (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            subject VARCHAR(255) NOT NULL,
            category VARCHAR(50) NOT NULL,
            message TEXT NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'pending',
            media_path LONGTEXT NULL,
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL
        );
    `);
    try { await pool.query("ALTER TABLE feedbacks ADD COLUMN media_path LONGTEXT NULL"); } catch(e) {}

    // 3. Activity Logs Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS activity_logs (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            action VARCHAR(255) NOT NULL,
            date VARCHAR(20) NOT NULL,
            time VARCHAR(20) NOT NULL,
            ip_address VARCHAR(50) NULL,
            device VARCHAR(255) NULL,
            created_at BIGINT NOT NULL
        );
    `);

    // 4. Map Settings Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS map_settings (
            user_id INT PRIMARY KEY,
            map_type VARCHAR(20) NOT NULL DEFAULT 'standard',
            live_location TINYINT NOT NULL DEFAULT 0,
            gps_enabled TINYINT NOT NULL DEFAULT 1,
            real_time_tracking TINYINT NOT NULL DEFAULT 0,
            show_traffic TINYINT NOT NULL DEFAULT 0,
            show_disaster_zones TINYINT NOT NULL DEFAULT 1,
            show_evacuation_centers TINYINT NOT NULL DEFAULT 1,
            show_barangay_boundaries TINYINT NOT NULL DEFAULT 1,
            last_location VARCHAR(100) NULL,
            navigation_preference VARCHAR(50) NOT NULL DEFAULT 'Fastest Route',
            notification_radius INT NOT NULL DEFAULT 500,
            emergency_alert_radius INT NOT NULL DEFAULT 1000,
            auto_refresh TINYINT NOT NULL DEFAULT 1,
            dark_mode TINYINT NOT NULL DEFAULT 0,
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL
        );
    `);
    
    const mapColumns = [
        "navigation_preference VARCHAR(50) NOT NULL DEFAULT 'Fastest Route'",
        "notification_radius INT NOT NULL DEFAULT 500",
        "emergency_alert_radius INT NOT NULL DEFAULT 1000",
        "auto_refresh TINYINT NOT NULL DEFAULT 1",
        "dark_mode TINYINT NOT NULL DEFAULT 0"
    ];
    for (const col of mapColumns) {
        try { await pool.query(`ALTER TABLE map_settings ADD COLUMN ${col}`); } catch(e) {}
    }

    // 5. Incidents Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS incidents (
            id VARCHAR(20) PRIMARY KEY,
            category VARCHAR(50) NULL,
            details TEXT,
            lat DOUBLE NOT NULL,
            lng DOUBLE NOT NULL,
            reporter VARCHAR(100) NOT NULL,
            reporterPhone VARCHAR(15) NOT NULL,
            createdAt BIGINT NOT NULL,
            networkReceivedAt BIGINT,
            barangay VARCHAR(100) NULL,
            status VARCHAR(30) NOT NULL DEFAULT 'Draft',
            assignedUnit VARCHAR(50) DEFAULT NULL,
            sos_sent TINYINT NOT NULL DEFAULT 0,
            closed_at BIGINT NULL,
            closed_by VARCHAR(100) NULL,
            assignedVehicle VARCHAR(100) DEFAULT NULL,
            assignedResponders VARCHAR(255) DEFAULT NULL,
            resolutionDate BIGINT NULL,
            notes TEXT NULL
        );
    `);

    const incidentColumns = [
        "sos_sent TINYINT NOT NULL DEFAULT 0",
        "closed_at BIGINT NULL",
        "closed_by VARCHAR(100) NULL",
        "assignedVehicle VARCHAR(100) DEFAULT NULL",
        "assignedResponders VARCHAR(255) DEFAULT NULL",
        "resolutionDate BIGINT NULL",
        "notes TEXT NULL",
        "barangay VARCHAR(100) NULL",
        "responseProgress VARCHAR(30) DEFAULT NULL",
        "reporterId INT NULL",
        "media LONGTEXT",
        "has_sent_messages TINYINT NOT NULL DEFAULT 0",
        "assigned_agency VARCHAR(50) NULL"
    ];
    for (const col of incidentColumns) {
        try { await pool.query(`ALTER TABLE incidents ADD COLUMN ${col}`); } catch(e) {}
    }

    // Migration: Ensure category allows NULL for draft incidents and reporterPhone fits device IDs
    try {
        await pool.query("ALTER TABLE incidents MODIFY COLUMN category VARCHAR(50) NULL");
    } catch(e) {}
    try {
        await pool.query("ALTER TABLE incidents MODIFY COLUMN reporterPhone VARCHAR(60) NOT NULL");
    } catch(e) {}

    // 6. Incident Events (History) Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS incident_events (
            id INT AUTO_INCREMENT PRIMARY KEY,
            incident_id VARCHAR(20) NOT NULL,
            ticket_number VARCHAR(50) NULL,
            event_status VARCHAR(100) NOT NULL,
            previous_status VARCHAR(50) NULL,
            new_status VARCHAR(50) NULL,
            actor_source VARCHAR(100) NOT NULL,
            date_str VARCHAR(20) NOT NULL,
            time_str VARCHAR(20) NOT NULL,
            timestamp BIGINT NOT NULL,
            INDEX(incident_id)
        );
    `);

    // 6.5. Messages Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS messages (
            id INT AUTO_INCREMENT PRIMARY KEY,
            incident_id VARCHAR(50) NOT NULL,
            sender_id VARCHAR(50) NOT NULL,
            sender_role VARCHAR(50) NOT NULL,
            message_type VARCHAR(20) NOT NULL DEFAULT 'text',
            message_content TEXT NULL,
            media_url LONGTEXT NULL,
            client_message_id VARCHAR(100) NULL,
            timestamp BIGINT NOT NULL,
            INDEX(incident_id),
            INDEX(client_message_id)
        );
    `);
    try { await pool.query("ALTER TABLE messages MODIFY COLUMN media_url LONGTEXT NULL"); } catch(e) {}
    try { await pool.query("ALTER TABLE messages ADD COLUMN client_message_id VARCHAR(100) NULL"); } catch(e) {}
    try { await pool.query("ALTER TABLE messages ADD COLUMN sender_role VARCHAR(50) NOT NULL DEFAULT 'Citizen App'"); } catch(e) {}
    try { await pool.query("ALTER TABLE messages ADD COLUMN message_type VARCHAR(20) NOT NULL DEFAULT 'text'"); } catch(e) {}
    try { await pool.query("ALTER TABLE messages ADD COLUMN message_content TEXT NULL"); } catch(e) {}
    try { await pool.query("ALTER TABLE messages MODIFY COLUMN sender_id VARCHAR(50) NOT NULL DEFAULT '0'"); } catch(e) {}

    // 7. Responders Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS responders (
            id VARCHAR(50) PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            type VARCHAR(20) NOT NULL,
            lat DOUBLE NOT NULL,
            lng DOUBLE NOT NULL,
            base_lat DOUBLE NULL,
            base_lng DOUBLE NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'available',
            icon VARCHAR(50) NOT NULL
        );
    `);
    try { await pool.query("ALTER TABLE responders ADD COLUMN base_lat DOUBLE NULL"); } catch(e) {}
    try { await pool.query("ALTER TABLE responders ADD COLUMN base_lng DOUBLE NULL"); } catch(e) {}

    // 7. Broadcasts / Town-Wide Alerts Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS broadcasts (
            id VARCHAR(50) PRIMARY KEY,
            title VARCHAR(150) NOT NULL,
            category VARCHAR(20) NOT NULL,
            message TEXT NOT NULL,
            alert_level VARCHAR(20) NULL,
            scope VARCHAR(20) DEFAULT 'town',
            barangay_id VARCHAR(100) NULL,
            is_active TINYINT DEFAULT 1,
            expires_at BIGINT NULL,
            timestamp BIGINT NOT NULL
        );
    `);
    
    const broadcastCols = [
        "alert_level VARCHAR(20) NULL",
        "scope VARCHAR(20) DEFAULT 'town'",
        "barangay_id VARCHAR(100) NULL",
        "is_active TINYINT DEFAULT 1",
        "expires_at BIGINT NULL"
    ];
    for (const col of broadcastCols) {
        try { await pool.query(`ALTER TABLE broadcasts ADD COLUMN ${col}`); } catch(e) {}
    }

    // 7.5 Barangay Assistance Requests & Emergency Button Workflow Tables
    await pool.query(`
        CREATE TABLE IF NOT EXISTS barangay_assistance_requests (
            id VARCHAR(60) PRIMARY KEY,
            barangay VARCHAR(100) NOT NULL,
            device_id VARCHAR(80) NULL,
            trigger_event_id VARCHAR(80) NULL,
            requested_by VARCHAR(100) NULL,
            incident_id VARCHAR(60) NULL,
            assistance_type VARCHAR(100) DEFAULT 'Additional Responders / Backup',
            location_label VARCHAR(255) NULL,
            lat DOUBLE NULL,
            lng DOUBLE NULL,
            affected_people VARCHAR(60) NULL,
            description TEXT NULL,
            photo_url LONGTEXT NULL,
            assigned_responder VARCHAR(100) NULL,
            verified_by VARCHAR(100) NULL,
            status VARCHAR(40) NOT NULL DEFAULT 'Pending',
            created_at BIGINT NOT NULL,
            updated_at BIGINT NULL,
            responded_at BIGINT NULL,
            resolved_at BIGINT NULL
        );
    `);
    const assistCols = [
        "device_id VARCHAR(80) NULL",
        "trigger_event_id VARCHAR(80) NULL",
        "assistance_type VARCHAR(100) DEFAULT 'Additional Responders / Backup'",
        "location_label VARCHAR(255) NULL",
        "affected_people VARCHAR(60) NULL",
        "photo_url LONGTEXT NULL",
        "assigned_responder VARCHAR(100) NULL",
        "verified_by VARCHAR(100) NULL",
        "updated_at BIGINT NULL"
    ];
    for (const col of assistCols) {
        try { await pool.query(`ALTER TABLE barangay_assistance_requests ADD COLUMN ${col}`); } catch(e) {}
    }

    await pool.query(`
        CREATE TABLE IF NOT EXISTS hardware_devices (
            device_id VARCHAR(80) PRIMARY KEY,
            secret_token VARCHAR(120) NOT NULL,
            barangay VARCHAR(100) NOT NULL,
            last_connection BIGINT NULL,
            last_press BIGINT NULL,
            status VARCHAR(30) DEFAULT 'online'
        );
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS hardware_button_events (
            id VARCHAR(80) PRIMARY KEY,
            device_id VARCHAR(80) NOT NULL,
            barangay VARCHAR(100) NOT NULL,
            event_nonce VARCHAR(140) NULL,
            press_sequence INT NULL,
            status VARCHAR(30) DEFAULT 'pending',
            acknowledged_by VARCHAR(100) NULL,
            report_id VARCHAR(80) NULL,
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL
        );
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS flood_zones (
            id VARCHAR(60) PRIMARY KEY,
            barangay VARCHAR(100) NOT NULL,
            device_id VARCHAR(80) NULL,
            trigger_event_id VARCHAR(80) NULL,
            incident_id VARCHAR(60) NULL,
            shape_type VARCHAR(30) NOT NULL,
            coordinates LONGTEXT NOT NULL,
            geojson LONGTEXT NULL,
            radius DOUBLE NULL,
            center_lat DOUBLE NULL,
            center_lng DOUBLE NULL,
            severity VARCHAR(30) DEFAULT 'high',
            location_label VARCHAR(255) NULL,
            description TEXT NULL,
            photo_url LONGTEXT NULL,
            created_by VARCHAR(100) NULL,
            verified_by VARCHAR(100) NULL,
            assigned_responder VARCHAR(100) NULL,
            status VARCHAR(40) DEFAULT 'Pending Verification',
            created_at BIGINT NOT NULL,
            updated_at BIGINT NULL
        );
    `);
    const floodCols = [
        "device_id VARCHAR(80) NULL",
        "trigger_event_id VARCHAR(80) NULL",
        "incident_id VARCHAR(60) NULL",
        "geojson LONGTEXT NULL",
        "center_lat DOUBLE NULL",
        "center_lng DOUBLE NULL",
        "photo_url LONGTEXT NULL",
        "verified_by VARCHAR(100) NULL",
        "assigned_responder VARCHAR(100) NULL",
        "updated_at BIGINT NULL"
    ];
    for (const col of floodCols) {
        try { await pool.query(`ALTER TABLE flood_zones ADD COLUMN ${col}`); } catch(e) {}
    }
    try { await pool.query("ALTER TABLE flood_zones MODIFY COLUMN status VARCHAR(40) DEFAULT 'Pending Verification'"); } catch(e) {}

    await pool.query(`
        CREATE TABLE IF NOT EXISTS barangay_notifications (
            id VARCHAR(80) PRIMARY KEY,
            barangay VARCHAR(100) NOT NULL,
            title VARCHAR(255) NOT NULL,
            message TEXT NOT NULL,
            severity VARCHAR(30) DEFAULT 'warning',
            sent_by VARCHAR(100) NULL,
            flood_zone_id VARCHAR(80) NULL,
            created_at BIGINT NOT NULL
        );
    `);

    // 8. Rescue Vehicles Table & Assignment History Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS rescue_vehicles (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            number VARCHAR(50) NOT NULL DEFAULT '',
            plate_number VARCHAR(50) NULL,
            type VARCHAR(80) NOT NULL,
            agency VARCHAR(100) NOT NULL DEFAULT 'Barangay',
            barangay VARCHAR(100) NULL,
            capacity VARCHAR(80) NULL,
            photo_url LONGTEXT NULL,
            description TEXT NULL,
            driver VARCHAR(100) NULL,
            status VARCHAR(50) NOT NULL DEFAULT 'Available',
            fuel_status VARCHAR(50) NULL,
            current_incident_id VARCHAR(60) NULL,
            is_active TINYINT NOT NULL DEFAULT 1,
            created_by VARCHAR(100) NULL,
            created_at BIGINT NULL,
            updated_at BIGINT NULL,
            lat DOUBLE NULL,
            lng DOUBLE NULL
        );
    `);

    const vehicleCols = [
        "plate_number VARCHAR(50) NULL",
        "barangay VARCHAR(100) NULL",
        "capacity VARCHAR(80) NULL",
        "photo_url LONGTEXT NULL",
        "description TEXT NULL",
        "current_incident_id VARCHAR(60) NULL",
        "is_active TINYINT NOT NULL DEFAULT 1",
        "created_by VARCHAR(100) NULL",
        "created_at BIGINT NULL",
        "updated_at BIGINT NULL"
    ];
    for (const col of vehicleCols) {
        try { await pool.query(`ALTER TABLE rescue_vehicles ADD COLUMN ${col}`); } catch(e) {}
    }
    try { await pool.query("ALTER TABLE rescue_vehicles MODIFY COLUMN agency VARCHAR(100) NOT NULL DEFAULT 'Barangay'"); } catch(e) {}
    try { await pool.query("ALTER TABLE rescue_vehicles MODIFY COLUMN number VARCHAR(50) NOT NULL DEFAULT ''"); } catch(e) {}
    try { await pool.query("UPDATE rescue_vehicles SET plate_number = number WHERE (plate_number IS NULL OR plate_number = '') AND number IS NOT NULL"); } catch(e) {}

    await pool.query(`
        CREATE TABLE IF NOT EXISTS rescue_vehicle_assignments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            vehicle_id INT NOT NULL,
            vehicle_name VARCHAR(120) NOT NULL,
            plate_number VARCHAR(50) NOT NULL,
            barangay VARCHAR(100) NOT NULL,
            incident_id VARCHAR(60) NULL,
            action VARCHAR(40) NOT NULL,
            previous_status VARCHAR(40) NULL,
            new_status VARCHAR(40) NOT NULL,
            assigned_by VARCHAR(100) NOT NULL,
            remarks TEXT NULL,
            assigned_at BIGINT NOT NULL,
            returned_at BIGINT NULL,
            INDEX idx_vehicle_id (vehicle_id),
            INDEX idx_barangay (barangay),
            INDEX idx_incident_id (incident_id)
        );
    `);

    // 9. Water Devices Table
    await pool.query(`
        CREATE TABLE IF NOT EXISTS water_devices (
            id INT AUTO_INCREMENT PRIMARY KEY,
            device_id VARCHAR(50) UNIQUE NOT NULL,
            name VARCHAR(100) NOT NULL,
            type VARCHAR(50) NOT NULL,
            barangay VARCHAR(100) NOT NULL,
            location VARCHAR(255) NOT NULL,
            lat DOUBLE NOT NULL,
            lng DOUBLE NOT NULL,
            status VARCHAR(50) NOT NULL DEFAULT 'Operational',
            capacity VARCHAR(50) NULL,
            last_inspection BIGINT NULL,
            personnel VARCHAR(100) NULL,
            notes TEXT NULL
        );
    `);

    // 10. Persistent File Storage (for Render ephemeral filesystem workaround)
    await pool.query(`
        CREATE TABLE IF NOT EXISTS file_storage (
            filename VARCHAR(255) PRIMARY KEY,
            mime_type VARCHAR(100),
            data LONGBLOB,
            created_at BIGINT
        );
    `);

    // 11. Persistent Weather Status (Singleton for Pozorrubio)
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

    // 12. Weather Status Audit Logs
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

    // Seed initial weather status only if empty (never overwrite existing)
    const [weatherCount] = await pool.query("SELECT COUNT(*) as count FROM weather_status WHERE id = 1");
    if (weatherCount[0].count === 0) {
        const nowMs = Date.now();
        await pool.query(`
            INSERT INTO weather_status (id, status, title, message, color, updated_by, updated_by_name, updated_at, updated_at_iso)
            VALUES (1, 'NORMAL', 'NORMAL WEATHER', 'Current weather conditions are normal. Continue monitoring official announcements.', 'white', 1, 'MDRRMO Command Center', ?, ?)
        `, [nowMs, new Date(nowMs).toISOString()]);
        console.log("Initial weather status seeded as NORMAL.");
    }

    // Preseed responders table if empty
    const [responderCount] = await pool.query("SELECT COUNT(*) as count FROM responders");
    if (responderCount[0].count === 0) {
        await pool.query(`
            INSERT INTO responders (id, name, type, lat, lng, status, icon) VALUES
            ('poz-ems-1', 'Pozorrubio Ambulance 1', 'medical', 16.1086, 120.5424, 'available', 'fa-truck-medical'),
            ('poz-ems-2', 'Pangasinan Red Cross (Manaoag Sub)', 'medical', 16.0435, 120.4850, 'available', 'fa-truck-medical'),
            ('poz-fire-1', 'Pozorrubio BFP Fire Truck 1', 'fire', 16.1145, 120.5466, 'available', 'fa-fire-extinguisher'),
            ('poz-police-1', 'Pozorrubio PNP Mobile Patrol 1', 'police', 16.1115, 120.5484, 'available', 'fa-shield-halved'),
            ('poz-police-2', 'Pozorrubio PNP Mobile Patrol 2', 'police', 16.0820, 120.5180, 'available', 'fa-shield-halved');
        `);
    }

    // Ensure the old 'admin' account is removed so it no longer works and doesn't block the new account insertion
    await pool.query("DELETE FROM users WHERE email = 'admin'");

    // Check if the specific admin accounts exist
    const [adminCount] = await pool.query("SELECT COUNT(*) as count FROM users WHERE email IN ('mdrrmo@pozorrubio.gov.ph', 'bfp@pozorrubio.gov.ph', 'pnp@pozorrubio.gov.ph', 'buneg@pozorrubio.gov.ph')");
    
    if (adminCount[0].count < 4) {
        // Use INSERT IGNORE in case some exist but not others
        await pool.query(`
            INSERT IGNORE INTO users (name, email, phone, password, type, active, barangay) VALUES
            ('MDRRMO Command Center', 'mdrrmo@pozorrubio.gov.ph', '09998887777', '$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa', 'mdrrmo_admin', 1, NULL),
            ('BFP Admin', 'bfp@pozorrubio.gov.ph', '09998887771', '$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa', 'bfp_admin', 1, NULL),
            ('PNP Admin', 'pnp@pozorrubio.gov.ph', '09998887772', '$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa', 'pnp_admin', 1, NULL),
            ('Brgy Buneg Admin', 'buneg@pozorrubio.gov.ph', '09998887773', '$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa', 'barangay_admin', 1, 'Buneg');
        `);
        console.log("Admin panel accounts seeded/updated.");
    }

    // Force update MDRRMO Command Center name
    await pool.query("UPDATE users SET name = 'MDRRMO Command Center' WHERE email = 'mdrrmo@pozorrubio.gov.ph'");


    // Backward compatibility: upgrade old 'authority' type to 'mdrrmo_admin'
    await pool.query("UPDATE users SET type = 'mdrrmo_admin' WHERE type = 'authority'");
    
    // Force reset all admin passwords to 'admin123' to fix login issues
    await pool.query("UPDATE users SET password = '$2a$10$k6wbWJ.rj6RCXNk77kA05exX1388On0zjFFzBNc.HKd3flkaXxeDa' WHERE email LIKE '%@pozorrubio.gov.ph'");
    console.log("Admin passwords forced to admin123.");
}

module.exports = { initDatabase };
