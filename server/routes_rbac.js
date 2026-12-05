const { verifyAdmin } = require('./middleware/auth.js');

module.exports = function(app, getDBState, pool, useMySQL) {

    const normalizeBrgy = (val) => String(val || '').trim().replace(/^(barangay|brgy\.?)\s+/i, '').trim().toLowerCase();

    const isBarangayFloodPolygonRecord = (i) => {
        const d = String((i && i.details) || '').trim().toUpperCase();
        return d.startsWith('[BARANGAY FLOOD ALERT') || d.startsWith('[BARANGAY FLOOD REPORT');
    };

    const isBarangayAssistanceIncident = (i) => {
        const d = String((i && i.details) || '').trim().toUpperCase();
        const phone = String((i && i.reporterPhone) || '').trim().toUpperCase();
        return d.startsWith('[BARANGAY ASSISTANCE REQUEST') || phone.startsWith('ALERTO-BRGY-') || phone.startsWith('ALERTO-DEMO-');
    };

    const normalizeIncidentCategory = (i) => {
        if (!i) return null;
        const statusLower = String(i.status || '').trim().toLowerCase();
        const raw = String(i.category || i.type || '').trim().toLowerCase();
        if (!raw || raw === 'draft') return null;
        if (raw === 'medical' || raw === 'med' || raw === 'ambulance' || raw === 'health') return 'medical';
        if (raw === 'fire' || raw === 'bfp') return 'fire';
        if (raw === 'police' || raw === 'crime' || raw === 'pnp' || raw === 'law enforcement') return 'police';
        if (raw === 'barangay' || raw === 'brgy') return 'barangay';
        if (raw === 'roadcrash' || raw === 'road_crash' || raw === 'road crash' || raw === 'road-crash' || raw === 'accident' || raw === 'vehicular' || raw === 'crash') return 'roadcrash';
        if (raw === 'report' || raw === 'general report' || raw === 'other' || raw === 'flood' || raw === 'rescue' || raw === 'disaster' || raw === 'hardware emergency') return 'report';
        return statusLower === 'draft' ? null : 'report';
    };

    const filterIncidents = (incidents, assigned_agency, barangay = null) => {
        return (incidents || []).filter(i => {
            if (isBarangayFloodPolygonRecord(i)) return false;
            let agency = i.assigned_agency;
            const cat = (i.category || '').toLowerCase();
            if (!agency) {
                if (cat === 'fire') agency = 'BFP';
                else if (cat === 'crime' || cat === 'police') agency = 'PNP';
                else if (cat === 'barangay') agency = 'Barangay';
                else agency = 'MDRRMO';
            }
            if (barangay || assigned_agency === 'Barangay') {
                const incBrgy = normalizeBrgy(i.barangay);
                const targetBrgy = normalizeBrgy(barangay);
                return (agency === 'Barangay' || cat === 'barangay' || isBarangayAssistanceIncident(i)) && Boolean(incBrgy) && incBrgy === targetBrgy;
            }
            if (assigned_agency === 'MDRRMO') {
                // MDRRMO account ONLY receives 'report' category citizen reports (and official Barangay Assistance Requests to MDRRMO).
                // Strictly exclude BARANGAY, MEDICAL, POLICE, ROADCRASH, and FIRE citizen reports.
                if (isBarangayAssistanceIncident(i)) return true;
                return normalizeIncidentCategory(i) === 'report';
            }
            if (assigned_agency && assigned_agency !== 'ALL') {
                if (agency !== assigned_agency) return false;
            }
            return true;
        });
    };

    app.get('/api/auth/me', verifyAdmin(), (req, res) => {
        res.json({ user: req.admin });
    });

    app.get('/api/admin/incidents', verifyAdmin(), async (req, res) => {
        const state = await getDBState();
        res.json({ incidents: (state.incidents || []).filter(i => !isBarangayFloodPolygonRecord(i)) });
    });

    app.get('/api/bfp/incidents', verifyAdmin(['bfp_admin']), async (req, res) => {
        const state = await getDBState();
        res.json({ incidents: filterIncidents(state.incidents, 'BFP') });
    });

    app.get('/api/pnp/incidents', verifyAdmin(['pnp_admin']), async (req, res) => {
        const state = await getDBState();
        res.json({ incidents: filterIncidents(state.incidents, 'PNP') });
    });

    app.get('/api/mdrrmo/incidents', verifyAdmin(['mdrrmo_admin']), async (req, res) => {
        const state = await getDBState();
        res.json({ incidents: filterIncidents(state.incidents, 'MDRRMO') });
    });

    app.get('/api/barangays/:id/incidents', verifyAdmin(['barangay_admin']), async (req, res) => {
        // Enforce the user can only fetch their own barangay (case-insensitive check)
        const userBrgy = normalizeBrgy(req.admin.barangay);
        const paramBrgy = normalizeBrgy(decodeURIComponent(req.params.id || ''));
        if (userBrgy !== paramBrgy) {
            return res.status(403).json({ error: "Access denied to other barangay's incidents." });
        }
        const state = await getDBState();
        res.json({ incidents: filterIncidents(state.incidents, 'Barangay', req.admin.barangay) });
    });

    // MDRRMO Assistance Requests
    app.get('/api/mdrrmo/assistance-requests', verifyAdmin(['mdrrmo_admin']), async (req, res) => {
        const state = await getDBState();
        res.json({ requests: state.barangay_assistance_requests || [] });
    });

    // MDRRMO Alerts
    app.post('/api/mdrrmo/alerts', verifyAdmin(['mdrrmo_admin']), async (req, res) => {
        // Town-wide alert creation logic here
        const { title, message, category, alert_level } = req.body;
        const ts = Date.now();
        const id = `ALERT-${ts}`;
        
        if (useMySQL) {
            await pool.query(
                "INSERT INTO broadcasts (id, title, category, message, alert_level, scope, timestamp) VALUES (?, ?, ?, ?, ?, 'town', ?)",
                [id, title || '', category || 'warning', message, alert_level || 'WHITE', ts]
            );
        }
        
        const alertData = { id, title, category, message, alert_level, scope: 'town', timestamp: ts };
        app.get('io').emit('new-broadcast', alertData);

        res.json({ success: true, alert: alertData });
    });

    // Barangay Assistance Requests
    app.post('/api/barangay/assistance-request', verifyAdmin(['barangay_admin']), async (req, res) => {
        const { lat, lng, description, incident_id } = req.body;
        const barangay_id = req.admin.barangay; // Force from token
        const reqId = `BRGY-REQ-${Date.now()}`;
        const ts = Date.now();
        
        if (useMySQL) {
            await pool.query(
                "INSERT INTO barangay_assistance_requests (id, barangay, requested_by, incident_id, lat, lng, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [reqId, barangay_id, req.admin.name, incident_id || null, lat, lng, description || '', ts]
            );
        }
        
        // Notify MDRRMO via Socket
        const reqData = { id: reqId, barangay: barangay_id, requested_by: req.admin.name, incident_id, lat, lng, description, status: 'Pending', created_at: ts };
        
        // Emit specifically to MDRRMO admins if they joined a room, or emit globally and let frontend filter
        // We can use a socket room if we implement socket auth, else emit globally for now and MDRRMO filters it
        app.get('io').emit('barangay-assistance-request', reqData);

        res.json({ success: true, request: reqData });
    });
};
