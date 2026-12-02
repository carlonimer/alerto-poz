import 'package:flutter/foundation.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;


typedef EventCallback = void Function(dynamic data);

class SocketService {
  static io.Socket? _socket;
  static bool _connected = false;

  // Use your computer's IP for local testing on a physical device, or your Render URL
  static const String serverUrl = 'https://alerto-poz.onrender.com'; // Production
  // static const String serverUrl = 'http://localhost:3000'; // Web / iOS Emulator
  // static const String serverUrl = 'http://192.168.100.131:3000'; // Local Network IP

  static final Map<String, List<EventCallback>> _listeners = {};

  static bool get isConnected => _connected;
  static bool disableConnectionForTesting = false;

  static void init() {
    if (disableConnectionForTesting) return;
    if (_socket != null) return;

    _socket = io.io(
      serverUrl,
      io.OptionBuilder()
          .setTransports(['websocket', 'polling'])
          .enableAutoConnect()
          .enableReconnection()
          .setReconnectionDelay(2000)
          .build(),
    );

    _socket!.onConnect((_) {
      _connected = true;
      debugPrint('[Socket] Connected: ${_socket!.id}');
    });

    _socket!.onDisconnect((_) {
      _connected = false;
      debugPrint('[Socket] Disconnected');
    });

    _socket!.onConnectError((err) {
      _connected = false;
      debugPrint('[Socket] Connect error: $err');
    });

    // Re-attach all registered event listeners to the underlying socket
    for (final event in _listeners.keys) {
      _attachSocketDispatcher(event);
    }

    _socket!.connect();
  }

  static void _attachSocketDispatcher(String event) {
    if (_socket == null) return;
    _socket!.off(event);
    _socket!.on(event, (data) {
      final callbacks = List<EventCallback>.from(_listeners[event] ?? const []);
      for (final cb in callbacks) {
        try {
          cb(data);
        } catch (e) {
          debugPrint('[Socket] Error in listener for $event: $e');
        }
      }
    });
  }

  static void on(String event, EventCallback callback) {
    _listeners.putIfAbsent(event, () => <EventCallback>[]);
    if (_listeners[event]!.contains(callback)) {
      debugPrint('[Socket] Callback already registered for event "$event", skipping duplicate');
      return;
    }
    final wasEmpty = _listeners[event]!.isEmpty;
    _listeners[event]!.add(callback);
    if (wasEmpty && _socket != null) {
      _attachSocketDispatcher(event);
    }
  }

  /// Removes listeners for [event]. If [handler] is given, only that specific
  /// listener is removed (other screens' listeners stay attached).
  static void off(String event, [EventCallback? handler]) {
    if (handler != null) {
      _listeners[event]?.remove(handler);
      if (_listeners[event]?.isEmpty ?? true) {
        _listeners.remove(event);
        _socket?.off(event);
      }
    } else {
      _listeners.remove(event);
      _socket?.off(event);
    }
  }

  static void emit(String event, dynamic data) {
    _socket?.emit(event, data);
  }

  /// Emit with acknowledgement callback — used for SOS report to get real ticket ID
  /// Web equivalent: socket.emit('citizen-sos-report', payload, (response) => { ... })
  static void emitWithAck(String event, dynamic data, Function(dynamic) ack) {
    try {
      _socket?.emitWithAck(event, data, ack: (response) {
        ack(response);
      });
    } catch (e) {
      debugPrint('[Socket] emitWithAck error: $e');
      ack(null);
    }
  }

  static void disconnect() {
    _socket?.disconnect();
    _socket?.dispose();
    _socket = null;
    _connected = false;
  }

  // ───────── Convenience emitters ─────────

  /// Emit SOS report WITHOUT callback (for follow-up messages)
  static void emitSosReport(Map<String, dynamic> payload) {
    emit('citizen-sos-report', payload);
  }

  /// Emit SOS report WITH callback (for first activation — gets real ticket ID)
  /// Web: socket.emit('citizen-sos-report', this.activeIncident, async (response) => { ... })
  static void emitSosReportWithAck(Map<String, dynamic> payload, Function(dynamic) ack) {
    emitWithAck('citizen-sos-report', payload, ack);
  }

  static void emitCallStatus(Map<String, dynamic> payload) {
    emit('citizen-call-status-change', payload);
  }

  static void emitCheckin(Map<String, dynamic> payload) {
    emit('citizen-checkin-alert', payload);
  }

  static void registerCitizenBarangay(String barangay) {
    final cleaned = barangay.trim();
    if (cleaned.isNotEmpty) {
      emit('register-citizen-barangay', {'barangay': cleaned});
    }
  }

  // ───────── Convenience listeners (EXACT web event names) ─────────

  /// Web: socket.on('broadcast-advisory', (data) => { ... })
  static void onBroadcastAdvisory(EventCallback cb) => on('broadcast-advisory', cb);

  /// Live barangay flood zone polygon updates
  static void onFloodZoneUpdated(EventCallback cb) => on('flood-zone-updated', cb);

  /// Instant barangay flood alert (polygon + kabarangay notification)
  static void onBarangayFloodAlert(EventCallback cb) => on('barangay-flood-alert', cb);

  /// Barangay-scoped community notification
  static void onBarangayCommunityNotification(EventCallback cb) =>
      on('barangay-community-notification', cb);

  /// Web: socket.on('chat-message-receive', (msg) => { ... })
  static void onChatMessageReceive(EventCallback cb) => on('chat-message-receive', cb);

  /// Web: socket.on('incident-updated', (incident) => { ... })
  static void onIncidentUpdated(EventCallback cb) => on('incident-updated', cb);

  /// Web: socket.on('init-state', (db) => { ... })
  static void onInitState(EventCallback cb) => on('init-state', cb);

  /// Web: socket.on('responder-updated', (responder) => { ... })
  static void onResponderUpdated(EventCallback cb) => on('responder-updated', cb);

  /// Web: socket.on('profile-updated', (user) => { ... })
  static void onProfileUpdated(EventCallback cb) => on('profile-updated', cb);

  /// Real-time ID verification status change notification
  static void onIdVerificationUpdated(EventCallback cb) => on('id-verification-updated', cb);

  /// Web: socket.on('call-status-updated', (data) => { ... })
  static void onCallStatusUpdated(EventCallback cb) => on('call-status-updated', cb);

  // ───────── Legacy listeners (kept for backward compatibility) ─────────

  static void onBroadcastAlert(EventCallback cb) => on('broadcast-alert', cb);
  static void onCallStatusChange(EventCallback cb) => on('call-status-change', cb);
  static void onIncidentAck(EventCallback cb) => on('incident-ack', cb);
  static void onDispatchUpdate(EventCallback cb) => on('dispatch-update', cb);
}
