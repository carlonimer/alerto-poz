import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:latlong2/latlong.dart';
import 'package:image_picker/image_picker.dart';
import 'package:image_cropper/image_cropper.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../models/user.dart';
import '../services/api_service.dart';
import '../services/socket_service.dart';
import '../services/location_service.dart';
import '../services/barangay_service.dart';
import '../main.dart';
import 'sos_chat_screen.dart';
import 'call_screen.dart';
import 'login_screen.dart';
import 'history_screen.dart';
import 'profile_screen.dart';
import 'id_verification_screen.dart';
import '../widgets/terms_and_conditions_modal.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen>
    with TickerProviderStateMixin, WidgetsBindingObserver {
  final MapController _mapController = MapController();
  UserModel? _user;
  List<dynamic> _incidents = [];
  List<dynamic> _responders = [];
  List<dynamic> _broadcasts = [];
  List<dynamic> _floodZones = [];
  final Set<String> _seenBarangayNotifIds = {};
  int _floodFocusIdx = 0;
  LatLng? _myLocation;
  String _currentAddress = 'Locating...';
  String? _resolvedBarangay;
  int _locationSeq = 0;
  bool _showBroadcastBanner = false;
  Map<String, dynamic>? _latestBroadcast;
  Map<String, dynamic>? _weatherStatus;
  bool _isWeatherMinimized = false;

  late AnimationController _pulseController;
  late Animation<double> _pulseAnimation;

  // SOS Flow variables
  Timer? _sosTimer;

  // Hazard Map Overlays
  bool _showFloodOverlay = false;
  bool _showWaterOverlay = false;

  // Map settings
  String _selectedMapType = 'default';
  bool _showMapTypeMenu = false;

  // Terms and Conditions Agreement state
  bool _checkingTerms = true;
  bool _termsAccepted = false;
  bool _submittingTerms = false;
  String _requiredTermsVersion = ApiService.currentTermsVersion;
  String _privacyVersion = ApiService.currentPrivacyVersion;
  String _termsEffectiveDate = 'October 29, 2026';
  String? _termsError;

  static const LatLng _pozCenter = LatLng(16.1086, 120.5424);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1500),
    )..repeat();
    _pulseAnimation = Tween<double>(begin: 0.0, end: 1.0).animate(
      CurvedAnimation(parent: _pulseController, curve: Curves.easeOut),
    );
    _loadUser();
    _initSocket();
    _loadData();
    _loadWeatherStatus();
    _getMyLocation();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    SocketService.off('broadcast-alert');
    SocketService.off('incident-ack');
    SocketService.off('weather-status-updated');
    SocketService.off('flood-zone-updated');
    SocketService.off('barangay-flood-alert');
    SocketService.off('barangay-community-notification');
    _pulseController.dispose();
    _sosTimer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _checkTermsStatus();
      _loadWeatherStatus();
    }
  }

  Future<void> _loadUser() async {
    final data = await ApiService.getUser();
    if (data != null && mounted) {
      final user = UserModel.fromJson(data);
      setState(() {
        _user = user;
        if (user.mapSettings != null && user.mapSettings!['map_type'] != null) {
          _selectedMapType = user.mapSettings!['map_type'];
        }
      });
      _registerCitizenBarangayRoom();
      if (!user.isIdApproved) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted) return;
          Navigator.pushAndRemoveUntil(
            context,
            MaterialPageRoute(builder: (_) => const IdVerificationScreen()),
            (_) => false,
          );
        });
        return;
      }
      _checkActiveIncident();
    }
    await _checkTermsStatus();
    _refreshSessionFromServer();
  }

  Future<void> _refreshSessionFromServer() async {
    try {
      final res = await ApiService.validateSession();
      if (!mounted) return;
      if (res['valid'] == true && res['user'] is Map<String, dynamic>) {
        final remoteUserMap = res['user'] as Map<String, dynamic>;
        await ApiService.updateUserLocal(remoteUserMap);
        if (!mounted) return;
        final updatedUser = UserModel.fromJson(remoteUserMap);
        setState(() {
          _user = updatedUser;
          if (updatedUser.mapSettings != null &&
              updatedUser.mapSettings!['map_type'] != null) {
            _selectedMapType = updatedUser.mapSettings!['map_type'];
          }
        });
        if (!updatedUser.isIdApproved) {
          Navigator.pushAndRemoveUntil(
            context,
            MaterialPageRoute(builder: (_) => const IdVerificationScreen()),
            (_) => false,
          );
        }
      }
    } catch (_) {}
  }

  Future<void> _checkTermsStatus() async {
    if (!mounted) return;
    setState(() {
      _checkingTerms = true;
      _termsError = null;
    });
    try {
      final res = await ApiService.getTermsStatus();
      if (!mounted) return;
      final statusCode = res['_statusCode'] as int? ?? 200;
      if (statusCode == 200 && res['success'] == true) {
        final reqVer =
            res['requiredVersion']?.toString() ?? ApiService.currentTermsVersion;
        final privVer = res['privacyVersion']?.toString() ??
            ApiService.currentPrivacyVersion;
        final effDate =
            res['effectiveDate']?.toString() ?? 'October 29, 2026';
        final accepted =
            res['accepted'] == true && res['acceptedVersion'] == reqVer;
        setState(() {
          _requiredTermsVersion = reqVer;
          _privacyVersion = privVer;
          _termsEffectiveDate = effDate;
          _termsAccepted = accepted;
          _checkingTerms = false;
          _termsError = null;
        });
      } else {
        setState(() {
          _termsAccepted = false;
          _checkingTerms = false;
          _termsError = res['error']?.toString() ??
              'Unable to verify agreement status with the server. Please check your connection and retry.';
        });
      }
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _termsAccepted = false;
        _checkingTerms = false;
        _termsError =
            'Unable to verify agreement status with the server. Please check your internet connection and retry.';
      });
    }
  }

  Future<void> _handleAcceptTerms() async {
    if (_submittingTerms) return;
    setState(() {
      _submittingTerms = true;
      _termsError = null;
    });
    try {
      final res = await ApiService.acceptTerms(
        termsVersion: _requiredTermsVersion,
        privacyVersion: _privacyVersion,
      );
      if (!mounted) return;
      final statusCode = res['_statusCode'] as int? ?? 200;
      final confirmed = statusCode == 200 &&
          res['success'] == true &&
          res['accepted'] == true &&
          res['acceptedVersion'] == _requiredTermsVersion;
      if (confirmed) {
        if (_user != null) {
          final updated = _user!.copyWith(
            termsAccepted: true,
            termsAcceptedVersion: _requiredTermsVersion,
            termsAcceptedAt: res['acceptedAt'] is int
                ? res['acceptedAt'] as int
                : int.tryParse(res['acceptedAt']?.toString() ?? ''),
            requiredTermsVersion: _requiredTermsVersion,
          );
          _user = updated;
          await ApiService.updateUserLocal(updated.toJson());
        }
        if (!mounted) return;
        setState(() {
          _termsAccepted = true;
          _submittingTerms = false;
          _termsError = null;
        });
      } else {
        setState(() {
          _termsAccepted = false;
          _submittingTerms = false;
          _termsError = res['error']?.toString() ??
              'Could not record your agreement on the server. Please try again.';
        });
      }
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _termsAccepted = false;
        _submittingTerms = false;
        _termsError =
            'Connection error: Could not save your agreement. Please check your internet connection and try again.';
      });
    }
  }

  Future<void> _handleTermsSignOut() async {
    await ApiService.clearSession();
    SocketService.disconnect();
    if (!mounted) return;
    Navigator.pushAndRemoveUntil(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (_) => false,
    );
  }

  Future<void> _checkActiveIncident() async {
    // Note: Never auto-navigate or auto-restore an active incident on startup or data load.
    // Active emergency reports must only be continued when the user explicitly taps CONTINUE in the warning dialog.
    if (_user == null) return;
    try {
      await ApiService.checkActiveIncident(_user!.id.toString());
    } catch (_) {}
  }

  Future<void> _loadWeatherStatus() async {
    final prefs = await SharedPreferences.getInstance();
    final isMin = prefs.getBool('is_weather_minimized') ?? false;
    final weather = await ApiService.getWeatherStatus();
    if (mounted) {
      setState(() {
        _isWeatherMinimized = isMin;
        if (weather != null) {
          _weatherStatus = weather;
        }
      });
    }
  }

  Future<void> _toggleWeatherMinimized() async {
    final newMin = !_isWeatherMinimized;
    setState(() {
      _isWeatherMinimized = newMin;
    });
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('is_weather_minimized', newMin);
  }

  String _normalizeBrgy(String? raw) {
    if (raw == null) return '';
    return raw
        .trim()
        .replaceFirst(RegExp(r'^(barangay|brgy\.?)\s+', caseSensitive: false), '')
        .trim()
        .toLowerCase();
  }

  void _registerCitizenBarangayRoom() {
    final candidates = <String>[];
    final addr = _user?.address ?? '';
    if (addr.trim().isNotEmpty) {
      candidates.add(addr);
    }
    if (_resolvedBarangay != null && _resolvedBarangay!.trim().isNotEmpty) {
      candidates.add(_resolvedBarangay!);
    }
    for (final c in candidates) {
      final norm = _normalizeBrgy(c);
      if (norm.isNotEmpty) {
        SocketService.registerCitizenBarangay(norm);
      }
    }
  }

  bool _isTargetBarangayMatch(String? targetBarangay) {
    final target = _normalizeBrgy(targetBarangay);
    if (target.isEmpty) return false;
    final userAddr = (_user?.address ?? '').toLowerCase();
    final detected = _normalizeBrgy(_resolvedBarangay);
    if (userAddr.isNotEmpty && userAddr.contains(target)) {
      return true;
    }
    if (detected.isNotEmpty && detected == target) {
      return true;
    }
    return false;
  }

  void _handleIncomingBarangayNotification(
    Map<String, dynamic> notif, {
    Map<String, dynamic>? floodZone,
  }) {
    final brgy = notif['barangay']?.toString();
    if (!_isTargetBarangayMatch(brgy)) return;
    final key = (notif['id'] ?? '${brgy}_${notif['created_at'] ?? ''}').toString();
    if (_seenBarangayNotifIds.contains(key)) return;
    _seenBarangayNotifIds.add(key);

    final bannerData = <String, dynamic>{
      'id': notif['id'],
      'title': notif['title']?.toString() ?? '🌊 FLOOD ALERT: Barangay ${brgy ?? ''}',
      'message': notif['message']?.toString() ?? 'May baha sa inyong barangay. Tingnan ang mapa.',
      'severity': notif['severity']?.toString() ?? 'high',
      'barangay': brgy,
      'center_lat': floodZone?['center_lat'] ?? notif['center_lat'],
      'center_lng': floodZone?['center_lng'] ?? notif['center_lng'],
      'flood_zone': floodZone,
    };

    if (!mounted) return;
    setState(() {
      _latestBroadcast = bannerData;
      _broadcasts.insert(0, bannerData);
      _showBroadcastBanner = true;
    });

    final lat = double.tryParse(bannerData['center_lat']?.toString() ?? '');
    final lng = double.tryParse(bannerData['center_lng']?.toString() ?? '');
    if (lat != null && lng != null) {
      _animatedMapMove(LatLng(lat, lng), 16.0);
    }
  }

  List<dynamic> _filterActiveFloodZones(List<dynamic> raw) {
    return raw.where((z) {
      if (z is! Map) return false;
      final st = (z['status'] ?? 'active').toString().toLowerCase();
      return !['deleted', 'subsided', 'rejected', 'resolved'].contains(st);
    }).toList();
  }

  void _initSocket() {
    SocketService.init();
    SocketService.onBroadcastAdvisory((data) {
      if (!mounted) return;
      setState(() {
        _latestBroadcast = data as Map<String, dynamic>;
        _broadcasts.insert(0, data);
        _showBroadcastBanner = true;
      });
      Future.delayed(const Duration(seconds: 8), () {
        if (mounted) setState(() => _showBroadcastBanner = false);
      });
    });
    SocketService.onInitState((db) {
      if (!mounted) return;
      if (db is Map && db['flood_zones'] is List) {
        setState(() {
          _floodZones = _filterActiveFloodZones(List<dynamic>.from(db['flood_zones']));
        });
      }
      _registerCitizenBarangayRoom();
    });
    SocketService.onFloodZoneUpdated((data) {
      if (!mounted) return;
      if (data is Map && data['flood_zones'] is List) {
        setState(() {
          _floodZones = _filterActiveFloodZones(List<dynamic>.from(data['flood_zones']));
        });
      } else if (data is Map && data['floodZone'] is Map) {
        final zone = Map<String, dynamic>.from(data['floodZone']);
        setState(() {
          _floodZones.removeWhere((z) => z is Map && z['id'] == zone['id']);
          final st = (zone['status'] ?? 'active').toString().toLowerCase();
          if (!['deleted', 'subsided', 'rejected', 'resolved'].contains(st)) {
            _floodZones.insert(0, zone);
          }
        });
      }
    });
    SocketService.onBarangayFloodAlert((data) {
      if (!mounted || data is! Map) return;
      Map<String, dynamic>? zone;
      if (data['floodZone'] is Map) {
        zone = Map<String, dynamic>.from(data['floodZone']);
        setState(() {
          _floodZones.removeWhere((z) => z is Map && z['id'] == zone!['id']);
          _floodZones.insert(0, zone);
        });
      }
      if (data['notification'] is Map) {
        _handleIncomingBarangayNotification(
          Map<String, dynamic>.from(data['notification']),
          floodZone: zone,
        );
      } else if (zone != null) {
        _handleIncomingBarangayNotification({
          'id': 'BN-FLOOD-${zone['id']}',
          'barangay': zone['barangay'],
          'title': '🌊 FLOOD ALERT: Barangay ${zone['barangay']}',
          'message': 'May baha sa ${zone['location_label'] ?? 'Barangay ${zone['barangay']}'}. ${zone['description'] ?? ''}',
          'severity': zone['severity'] ?? 'high',
          'created_at': zone['created_at'],
        }, floodZone: zone);
      }
    });
    SocketService.onBarangayCommunityNotification((data) {
      if (!mounted || data is! Map) return;
      final notif = Map<String, dynamic>.from(data);
      Map<String, dynamic>? linkedZone;
      final fzId = notif['flood_zone_id']?.toString();
      if (fzId != null && fzId.isNotEmpty) {
        for (final z in _floodZones) {
          if (z is Map && z['id']?.toString() == fzId) {
            linkedZone = Map<String, dynamic>.from(z);
            break;
          }
        }
      }
      _handleIncomingBarangayNotification(notif, floodZone: linkedZone);
    });
    SocketService.onIncidentAck((data) {
      if (!mounted) return;
      _loadData();
    });
    SocketService.on('incident-updated', (data) {
      if (!mounted) return;
      _loadData();
    });
    SocketService.on('new-incident-alert', (data) {
      if (!mounted) return;
      _loadData();
    });
    SocketService.on('weather-status-updated', (data) {
      if (!mounted) return;
      if (data is Map<String, dynamic>) {
        setState(() {
          _weatherStatus = data;
        });
      }
    });
    SocketService.onProfileUpdated((data) {
      if (!mounted || _user == null) return;
      final mapData = data as Map<String, dynamic>?;
      if (mapData != null && mapData['id'].toString() == _user!.id.toString() && mapData.containsKey('name')) {
        setState(() {
          _user = UserModel.fromJson(mapData);
        });
        _registerCitizenBarangayRoom();
      }
    });
  }

  Future<void> _loadData() async {
    final incidents = await ApiService.getIncidents();
    final responders = await ApiService.getResponders();
    final broadcasts = await ApiService.getBroadcasts();
    final floodZones = await ApiService.getFloodZones();
    if (mounted) {
      setState(() {
        _incidents = incidents;
        _responders = responders;
        _broadcasts = broadcasts;
        _floodZones = _filterActiveFloodZones(floodZones);
      });
    }
  }

  void _animatedMapMove(LatLng destLocation, double destZoom) {
    final latTween = Tween<double>(
        begin: _mapController.camera.center.latitude, end: destLocation.latitude);
    final lngTween = Tween<double>(
        begin: _mapController.camera.center.longitude, end: destLocation.longitude);
    final zoomTween = Tween<double>(
        begin: _mapController.camera.zoom, end: destZoom);

    final controller = AnimationController(
        duration: const Duration(milliseconds: 600), vsync: this);
    
    final Animation<double> animation =
        CurvedAnimation(parent: controller, curve: Curves.fastOutSlowIn);

    controller.addListener(() {
      _mapController.move(
          LatLng(latTween.evaluate(animation), lngTween.evaluate(animation)),
          zoomTween.evaluate(animation));
    });

    animation.addStatusListener((status) {
      if (status == AnimationStatus.completed || status == AnimationStatus.dismissed) {
        controller.dispose();
      }
    });

    controller.forward();
  }

  Future<void> _getMyLocation() async {
    final pos = await LocationService.getCurrentPosition();
    if (!mounted) return;
    if (pos != null) {
      setState(() {
        _myLocation = LatLng(pos.latitude, pos.longitude);
        _currentAddress = 'Locating...';
      });
      _animatedMapMove(_myLocation!, 18.5);
      _resolveAddress(pos.latitude, pos.longitude);
    } else {
      setState(() {
        _currentAddress = 'Location permissions denied';
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not fetch location. Please enable GPS.')),
      );
    }
  }

  Future<void> _resolveAddress(double lat, double lng) async {
    final seq = ++_locationSeq;
    try {
      debugPrint('[HomeScreen] Requesting address for ($lat, $lng), seq=$seq');
      final result = await BarangayService.resolveLocation(lat, lng);
      if (!mounted || seq != _locationSeq) {
        debugPrint('[HomeScreen] Stale location response ignored (seq=$seq, current=$_locationSeq)');
        return;
      }
      setState(() {
        _currentAddress = result.formattedAddress;
        _resolvedBarangay = result.barangay;
      });
      _registerCitizenBarangayRoom();
      debugPrint('[HomeScreen] UI Location updated: $_currentAddress (Barangay: $_resolvedBarangay, Source: ${result.source})');
    } catch (e) {
      debugPrint('[HomeScreen] Location resolution error: $e');
      if (mounted && seq == _locationSeq && _currentAddress == 'Locating...') {
        setState(() => _currentAddress = 'Unknown Location');
      }
    }
  }

  void _ensureAuthenticated(VoidCallback action) {
    if (_checkingTerms || !_termsAccepted) return;
    if (_user != null && !_user!.isIdApproved) {
      Navigator.pushAndRemoveUntil(
        context,
        MaterialPageRoute(builder: (_) => const IdVerificationScreen()),
        (_) => false,
      );
      return;
    }
    if (_user != null) {
      action();
    } else {
      Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      ).then((_) => _loadUser());
    }
  }


  Future<void> _pickProfileImage() async {
    final ImagePicker picker = ImagePicker();
    
    // Show options for Camera or Gallery
    final ImageSource? source = await showModalBottomSheet<ImageSource>(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (context) => SafeArea(
        child: Wrap(
          children: [
            Padding(
              padding: const EdgeInsets.all(16),
              child: Text('Select Image Source', style: GoogleFonts.outfit(fontSize: 18, fontWeight: FontWeight.bold)),
            ),
            ListTile(
              leading: const Icon(Icons.camera_alt, color: Colors.blue),
              title: const Text('Camera'),
              onTap: () => Navigator.pop(context, ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library, color: Colors.blue),
              title: const Text('Gallery'),
              onTap: () => Navigator.pop(context, ImageSource.gallery),
            ),
          ],
        ),
      ),
    );

    if (source == null) return;

    try {
      final XFile? image = await picker.pickImage(source: source);
      if (image == null) return;
      
      CroppedFile? croppedFile = await ImageCropper().cropImage(
        sourcePath: image.path,
        uiSettings: [
          AndroidUiSettings(
            toolbarTitle: 'Crop Profile Picture',
            toolbarColor: Colors.white,
            toolbarWidgetColor: Colors.black,
            initAspectRatio: CropAspectRatioPreset.original,
            lockAspectRatio: false,
            hideBottomControls: false,
          ),
          IOSUiSettings(
            title: 'Crop Profile Picture',
            aspectRatioLockEnabled: false,
            resetAspectRatioEnabled: true,
          ),
        ],
      );

      if (croppedFile == null) return;

      if (!mounted) return;
      if (_user?.id != null) {
        final res = await ApiService.updateProfilePicture(_user!.id.toString(), croppedFile.path);
        if (!mounted) return;
        if (res['success'] == true) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Profile picture updated successfully!')),
          );
          _loadUser(); // Refresh user data to show new image
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(res['message'] ?? 'Failed to upload image')),
          );
        }
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Failed to upload image. Please check permissions.')),
      );
    }
  }


  Future<void> _logout() async {
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Sign Out', style: GoogleFonts.outfit(fontWeight: FontWeight.bold)),
        content: Text('Are you sure you want to sign out?', style: GoogleFonts.outfit()),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          ElevatedButton(
            onPressed: () => Navigator.pop(context, true), 
            style: ElevatedButton.styleFrom(backgroundColor: Colors.red),
            child: const Text('Sign Out', style: TextStyle(color: Colors.white))
          ),
        ],
      ),
    );

    if (confirm == true) {
      await ApiService.clearSession();
      SocketService.disconnect();
      if (!mounted) return;
      Navigator.pushAndRemoveUntil(
        context,
        MaterialPageRoute(builder: (_) => const AuthGate()),
        (_) => false,
      );
    }
  }

  Color _getBroadcastColor(String severity) {
    switch (severity) {
      case 'evacuate':
        return Colors.red;
      case 'warning':
        return Colors.orange;
      default:
        return Colors.blue;
    }
  }

  bool get _showLabels => (_user?.mapSettings?['show_labels'] ?? 1) == 1 || _user?.mapSettings?['show_labels'] == true;
  bool get _showRoutes => (_user?.mapSettings?['show_routes'] ?? 1) == 1 || _user?.mapSettings?['show_routes'] == true;
  bool get _showMarkers => (_user?.mapSettings?['show_markers'] ?? 1) == 1 || _user?.mapSettings?['show_markers'] == true;
  bool get _locationControls => (_user?.mapSettings?['location_controls'] ?? 1) == 1 || _user?.mapSettings?['location_controls'] == true;

  List<Marker> _buildMarkers() {
    final markers = <Marker>[];

    // My location
    if (_myLocation != null) {
      markers.add(
        Marker(
          point: _myLocation!,
          width: 100,
          height: 100,
          rotate: true,
          child: AnimatedBuilder(
            animation: _pulseAnimation,
            builder: (context, child) {
              return GestureDetector(
                onTap: () {
                  if (_myLocation != null) {
                    _animatedMapMove(_myLocation!, 18.5);
                  }
                },
                child: Stack(
                  alignment: Alignment.center,
                  clipBehavior: Clip.none,
                  children: [
                  // Outer waving radar circle
                  Container(
                    width: 40 + (60 * _pulseAnimation.value),
                    height: 40 + (60 * _pulseAnimation.value),
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(
                        color: Colors.blue.withValues(alpha: 1.0 - _pulseAnimation.value),
                        width: 2,
                      ),
                      color: Colors.blue.withValues(alpha: (1.0 - _pulseAnimation.value) * 0.1),
                    ),
                  ),
                  // Inner map pin with profile picture
                  Positioned(
                    bottom: 50, // Anchor the bottom of the pin to the center of the marker
                    child: SizedBox(
                      width: 64,
                      height: 72,
                      child: Stack(
                        alignment: Alignment.topCenter,
                        children: [
                          Positioned(
                            bottom: 2,
                            child: Transform.rotate(
                              angle: 3.14159 / 4,
                              child: Container(
                                width: 12,
                                height: 12,
                                decoration: BoxDecoration(
                                  color: const Color(0xFFF05023), // Orange-red
                                  borderRadius: BorderRadius.circular(2),
                                  boxShadow: const [
                                    BoxShadow(
                                      color: Colors.black26,
                                      blurRadius: 2,
                                      offset: Offset(1, 1),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                          Container(
                            width: 64,
                            height: 64,
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(24), // More circular but not a circle
                              border: Border.all(color: const Color(0xFFF05023), width: 3), // Orange-red border
                              boxShadow: const [
                                BoxShadow(
                                  color: Colors.black12,
                                  blurRadius: 4,
                                ),
                              ],
                              image: DecorationImage(
                                image: _user != null && _user!.profileImage.isNotEmpty
                                    ? (_user!.profileImage.startsWith('data:image')
                                        ? MemoryImage(base64Decode(_user!.profileImage.split(',').last)) as ImageProvider
                                        : NetworkImage(
                                            _user!.profileImage.startsWith('http') 
                                                ? _user!.profileImage 
                                                : '${ApiService.baseUrl}${_user!.profileImage.startsWith('/') ? '' : '/'}${_user!.profileImage}'))
                                    : const AssetImage('assets/logo.png'),
                                fit: BoxFit.cover,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
                ),
              );
            }
          ),
        ),
      );
    }

    if (!_showMarkers) return markers;

    // Responder markers (Temporarily removed as requested)
    /*
    for (final r in _responders) {
      final lat = (r['lat'] as num?)?.toDouble() ?? 0;
      final lng = (r['lng'] as num?)?.toDouble() ?? 0;
      final type = r['type'] as String? ?? 'medical';
      Color c = type == 'medical'
          ? Colors.green
          : type == 'fire'
              ? Colors.orange
              : Colors.blue;
      markers.add(
        Marker(
          point: LatLng(lat, lng),
          width: 36,
          height: 36,
          child: Container(
            decoration: BoxDecoration(
              color: c,
              shape: BoxShape.circle,
            ),
            child: Icon(
              type == 'medical'
                  ? Icons.local_hospital_rounded
                  : type == 'fire'
                      ? Icons.local_fire_department_rounded
                      : Icons.local_police_rounded,
              color: Colors.white,
              size: 18,
            ),
          ),
        ),
      );
    }
    */

    // Live active barangay flood zone center markers (tappable for details)
    for (final rawZone in _floodZones) {
      if (rawZone is! Map) continue;
      final zone = Map<String, dynamic>.from(rawZone);
      double? cLat = double.tryParse(zone['center_lat']?.toString() ?? '');
      double? cLng = double.tryParse(zone['center_lng']?.toString() ?? '');
      if ((cLat == null || cLng == null) && zone['coordinates'] is List && (zone['coordinates'] as List).isNotEmpty) {
        final first = (zone['coordinates'] as List).first;
        if (first is List && first.length >= 2) {
          cLat = double.tryParse(first[0].toString());
          cLng = double.tryParse(first[1].toString());
        }
      }
      if (cLat == null || cLng == null) continue;
      final sevColor = _getFloodSeverityColor(zone['severity']?.toString());
      markers.add(
        Marker(
          point: LatLng(cLat, cLng),
          width: 140,
          height: 40,
          child: GestureDetector(
            onTap: () => _showFloodZoneSheet(zone),
            child: Center(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  color: sevColor,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: Colors.white, width: 1.5),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: 0.28),
                      blurRadius: 6,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.water_drop_rounded, color: Colors.white, size: 13),
                    const SizedBox(width: 4),
                    Flexible(
                      child: Text(
                        'BAHA: ${zone['barangay'] ?? ''}',
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.outfit(
                          color: Colors.white,
                          fontSize: 10.5,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }

    return markers;
  }

  Color _getFloodSeverityColor(String? severity) {
    final s = (severity ?? 'high').toLowerCase();
    if (s == 'critical') return const Color(0xFFDC2626);
    if (s == 'moderate') return const Color(0xFFCA8A04);
    if (s == 'low') return const Color(0xFF16A34A);
    return const Color(0xFFEA580C);
  }

  String _getFloodSeverityLabel(String? severity) {
    final s = (severity ?? 'high').toLowerCase();
    if (s == 'critical') return 'Critical (Chest–Roof Deep)';
    if (s == 'moderate') return 'Moderate (Knee Deep)';
    if (s == 'low') return 'Low (Ankle Deep / Passable)';
    return 'High (Waist Deep)';
  }

  List<Polygon> _buildLiveFloodPolygons() {
    final polys = <Polygon>[];
    for (final rawZone in _floodZones) {
      if (rawZone is! Map) continue;
      final coords = rawZone['coordinates'];
      if (coords is! List || coords.length < 3) continue;
      final points = <LatLng>[];
      for (final pt in coords) {
        if (pt is List && pt.length >= 2) {
          final lat = double.tryParse(pt[0].toString());
          final lng = double.tryParse(pt[1].toString());
          if (lat != null && lng != null) {
            points.add(LatLng(lat, lng));
          }
        }
      }
      if (points.length >= 3) {
        final col = _getFloodSeverityColor(rawZone['severity']?.toString());
        polys.add(
          Polygon(
            points: points,
            color: col.withValues(alpha: 0.35),
            borderColor: col,
            borderStrokeWidth: 3,
          ),
        );
      }
    }
    return polys;
  }

  Widget? _buildFloodPhotoWidget(String? rawPhotoUrl, {double maxHeight = 160}) {
    if (rawPhotoUrl == null || rawPhotoUrl.trim().isEmpty) return null;
    final trimmed = rawPhotoUrl.trim();

    Widget imgWidget;
    if (trimmed.startsWith('data:image')) {
      final commaIdx = trimmed.indexOf(',');
      if (commaIdx == -1) return null;
      try {
        final bytes = base64Decode(trimmed.substring(commaIdx + 1));
        imgWidget = Image.memory(
          bytes,
          height: maxHeight,
          fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => const SizedBox.shrink(),
        );
      } catch (_) {
        return null;
      }
    } else {
      final resolvedUrl = trimmed.startsWith('http')
          ? trimmed
          : '${ApiService.baseUrl}${trimmed.startsWith('/') ? '' : '/'}$trimmed';
      imgWidget = Image.network(
        resolvedUrl,
        height: maxHeight,
        fit: BoxFit.cover,
        errorBuilder: (_, __, ___) => const SizedBox.shrink(),
      );
    }

    return GestureDetector(
      onTap: () {
        showDialog(
          context: context,
          builder: (_) => Dialog(
            backgroundColor: Colors.black,
            insetPadding: const EdgeInsets.all(16),
            child: Stack(
              children: [
                InteractiveViewer(
                  child: Center(
                    child: trimmed.startsWith('data:image')
                        ? Image.memory(base64Decode(trimmed.substring(trimmed.indexOf(',') + 1)), fit: BoxFit.contain)
                        : Image.network(
                            trimmed.startsWith('http')
                                ? trimmed
                                : '${ApiService.baseUrl}${trimmed.startsWith('/') ? '' : '/'}$trimmed',
                            fit: BoxFit.contain,
                          ),
                  ),
                ),
                Positioned(
                  top: 8,
                  right: 8,
                  child: IconButton(
                    icon: const Icon(Icons.close_rounded, color: Colors.white),
                    onPressed: () => Navigator.pop(context),
                  ),
                ),
              ],
            ),
          ),
        );
      },
      child: ClipRRect(
        borderRadius: BorderRadius.circular(10),
        child: imgWidget,
      ),
    );
  }

  String _formatFloodTimestamp(dynamic rawTs) {
    DateTime? dt;
    if (rawTs is num) {
      dt = DateTime.fromMillisecondsSinceEpoch(rawTs.toInt()).toLocal();
    } else if (rawTs is String) {
      final asInt = int.tryParse(rawTs);
      if (asInt != null) {
        dt = DateTime.fromMillisecondsSinceEpoch(asInt).toLocal();
      } else {
        dt = DateTime.tryParse(rawTs)?.toLocal();
      }
    }
    dt ??= DateTime.now();
    final hour12 = dt.hour == 0 ? 12 : (dt.hour > 12 ? dt.hour - 12 : dt.hour);
    final ampm = dt.hour >= 12 ? 'PM' : 'AM';
    final min = dt.minute.toString().padLeft(2, '0');
    final sec = dt.second.toString().padLeft(2, '0');
    return '${dt.month}/${dt.day}/${dt.year}, $hour12:$min:$sec $ampm';
  }

  void _showFloodZoneSheet(Map<String, dynamic> zone) {
    final sevColor = _getFloodSeverityColor(zone['severity']?.toString());
    final sevLabel = _getFloodSeverityLabel(zone['severity']?.toString());
    final statusText = (zone['status']?.toString().trim().isNotEmpty ?? false)
        ? zone['status'].toString()
        : 'Active';
    final brgyName = zone['barangay']?.toString() ?? '';
    final locLabel = (zone['location_label']?.toString().trim().isNotEmpty ?? false)
        ? zone['location_label'].toString()
        : 'Barangay $brgyName';
    final descText = (zone['description']?.toString().trim().isNotEmpty ?? false)
        ? zone['description'].toString()
        : 'Iwasan ang binabahang lugar.';
    final reportedBy = (zone['created_by']?.toString().trim().isNotEmpty ?? false)
        ? zone['created_by'].toString()
        : 'Brgy $brgyName Admin';
    final reportedAt = _formatFloodTimestamp(zone['created_at']);
    final photoWidget = _buildFloodPhotoWidget(zone['photo_url']?.toString());

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(22, 14, 22, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: Colors.grey[300],
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 14),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    '🌊 FLOOD POLYGON: Brgy. $brgyName',
                    style: GoogleFonts.outfit(
                      fontWeight: FontWeight.w800,
                      fontSize: 17,
                      color: sevColor,
                    ),
                  ),
                ),
                IconButton(
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(),
                  icon: Icon(Icons.close_rounded, color: Colors.grey[600], size: 22),
                  onPressed: () => Navigator.pop(context),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              '📍 $locLabel',
              style: GoogleFonts.outfit(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: const Color(0xFF1E293B),
              ),
            ),
            const SizedBox(height: 6),
            RichText(
              text: TextSpan(
                style: GoogleFonts.outfit(fontSize: 13, color: const Color(0xFF475569)),
                children: [
                  const TextSpan(text: 'Severity: ', style: TextStyle(fontWeight: FontWeight.w700)),
                  TextSpan(text: sevLabel),
                ],
              ),
            ),
            const SizedBox(height: 4),
            RichText(
              text: TextSpan(
                style: GoogleFonts.outfit(fontSize: 13, color: const Color(0xFF475569)),
                children: [
                  const TextSpan(text: 'Status: ', style: TextStyle(fontWeight: FontWeight.w700)),
                  TextSpan(text: statusText),
                ],
              ),
            ),
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: const Color(0xFFF8FAFC),
                borderRadius: BorderRadius.circular(8),
                border: Border(left: BorderSide(color: sevColor, width: 3.5)),
              ),
              child: Text(
                descText,
                style: GoogleFonts.outfit(
                  fontSize: 13.5,
                  color: const Color(0xFF334155),
                ),
              ),
            ),
            if (photoWidget != null) ...[
              const SizedBox(height: 10),
              photoWidget,
            ],
            const SizedBox(height: 10),
            Text(
              'Reported: $reportedAt by $reportedBy',
              style: GoogleFonts.outfit(
                fontSize: 11.5,
                color: const Color(0xFF64748B),
              ),
            ),
            const SizedBox(height: 14),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: sevColor,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                onPressed: () => Navigator.pop(context),
                icon: const Icon(Icons.check_rounded),
                label: Text('Naiintindihan Ko', style: GoogleFonts.outfit(fontWeight: FontWeight.w700)),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _showIncidentSheet(Map<String, dynamic> incident) {
    showModalBottomSheet(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: Colors.grey[300],
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 20),
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.red.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Icon(Icons.warning_rounded, color: Colors.red),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        incident['category']?.toString().toUpperCase() ??
                            'INCIDENT',
                        style: GoogleFonts.outfit(
                          fontWeight: FontWeight.w700,
                          fontSize: 16,
                        ),
                      ),
                      Text(
                        'Status: ${incident['status'] ?? 'Active'}',
                        style: GoogleFonts.outfit(
                            fontSize: 13, color: Colors.grey[600]),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            _infoRow(Icons.person_outline_rounded,
                incident['reporter_name']?.toString() ?? 'Unknown'),
            _infoRow(Icons.phone_outlined,
                incident['reporter_phone']?.toString() ?? ''),
            if (incident['notes'] != null && incident['notes'].toString().isNotEmpty)
              _infoRow(Icons.notes_rounded, incident['notes'].toString()),
            if (incident['assignedUnit'] != null && incident['assignedUnit'].toString().isNotEmpty)
              _infoRow(Icons.group_outlined, 'Assigned Unit: ${incident['assignedUnit']}'),
            if (incident['assignedVehicle'] != null && incident['assignedVehicle'].toString().isNotEmpty)
              _infoRow(Icons.directions_car_outlined, 'Assigned Vehicle: ${incident['assignedVehicle']}'),
            const SizedBox(height: 16),
            ElevatedButton.icon(
              onPressed: () {
                Navigator.pop(context);
                Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => CallScreen(
                      user: _user,
                      isVideo: false,
                    ),
                  ),
                );
              },
              icon: const Icon(Icons.phone_rounded),
              label: const Text('Call Command Center'),
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.green,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _infoRow(IconData icon, String text) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Icon(icon, size: 16, color: Colors.grey[600]),
          const SizedBox(width: 8),
          Expanded(
              child: Text(text,
                  style: GoogleFonts.outfit(
                      fontSize: 14, color: Colors.grey[700]))),
        ],
      ),
    );
  }

  Widget _buildPersistentWeatherCard() {
    final status = (_weatherStatus?['status'] as String? ?? 'NORMAL').toUpperCase();
    final String title;
    final String message;
    final Color bgColor;
    final Color textColor;
    final Color subtextColor;
    final Color iconBoxColor;
    final Color iconColor;
    final IconData iconData;
    final Color borderColor;
    final String badgeText;
    final Color badgeBg;
    final Color badgeTextColor;

    if (status == 'WARNING') {
      title = 'WEATHER WARNING';
      message = _weatherStatus?['message'] as String? ??
          'Weather warning is currently in effect in Pozorrubio. Please stay alert and take necessary precautions.';
      bgColor = const Color(0xFF1D4ED8);
      textColor = Colors.white;
      subtextColor = const Color(0xFFE0E7FF);
      iconBoxColor = Colors.white.withValues(alpha: 0.2);
      iconColor = Colors.white;
      iconData = Icons.thunderstorm_rounded;
      borderColor = const Color(0xFF1E40AF);
      badgeText = 'WEATHER WARNING';
      badgeBg = Colors.white.withValues(alpha: 0.25);
      badgeTextColor = Colors.white;
    } else if (status == 'EXTREME') {
      title = 'EXTREME WEATHER WARNING';
      message = _weatherStatus?['message'] as String? ??
          'Extreme weather warning is currently in effect in Pozorrubio. Stay safe and follow official instructions from the MDRRMO.';
      bgColor = const Color(0xFFDC2626);
      textColor = Colors.white;
      subtextColor = const Color(0xFFFEE2E2);
      iconBoxColor = Colors.white.withValues(alpha: 0.2);
      iconColor = Colors.white;
      iconData = Icons.warning_amber_rounded;
      borderColor = const Color(0xFFB91C1C);
      badgeText = 'CRITICAL ADVISORY';
      badgeBg = Colors.white.withValues(alpha: 0.25);
      badgeTextColor = Colors.white;
    } else {
      title = 'NORMAL WEATHER';
      message = _weatherStatus?['message'] as String? ??
          'Current weather conditions are normal. Continue monitoring official announcements.';
      bgColor = Colors.white;
      textColor = const Color(0xFF0F172A);
      subtextColor = const Color(0xFF475569);
      iconBoxColor = const Color(0xFFFEF3C7);
      iconColor = const Color(0xFFD97706);
      iconData = Icons.wb_sunny_rounded;
      borderColor = const Color(0xFFE2E8F0);
      badgeText = 'MDRRMO WEATHER';
      badgeBg = const Color(0xFFDCFCE7);
      badgeTextColor = const Color(0xFF15803D);
    }

    if (_isWeatherMinimized) {
      return Positioned(
        top: 12,
        left: 16,
        right: 16,
        child: GestureDetector(
          onTap: _toggleWeatherMinimized,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: bgColor,
              borderRadius: BorderRadius.circular(24),
              border: Border.all(color: borderColor, width: 1.5),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withValues(alpha: 0.12),
                  blurRadius: 8,
                  offset: const Offset(0, 2),
                ),
              ],
            ),
            child: Row(
              children: [
                ScaleTransition(
                  scale: _pulseAnimation,
                  child: Container(
                    width: 28,
                    height: 28,
                    decoration: BoxDecoration(
                      color: iconBoxColor,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Icon(iconData, color: iconColor, size: 16),
                  ),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                  decoration: BoxDecoration(
                    color: badgeBg,
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: Text(
                    badgeText,
                    style: GoogleFonts.outfit(
                      fontSize: 8.5,
                      fontWeight: FontWeight.w800,
                      color: badgeTextColor,
                      letterSpacing: 0.5,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.outfit(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w800,
                      color: textColor,
                      letterSpacing: -0.2,
                    ),
                  ),
                ),
                IconButton(
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(),
                  icon: Icon(Icons.keyboard_arrow_down_rounded, color: textColor, size: 22),
                  onPressed: _toggleWeatherMinimized,
                  tooltip: 'Expand Weather Alert',
                ),
              ],
            ),
          ),
        ),
      );
    }

    final updaterName = _weatherStatus?['updated_by_name'] ?? 'MDRRMO Command Center';
    return Positioned(
      top: 12,
      left: 16,
      right: 16,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: bgColor,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: borderColor, width: 1.5),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.12),
              blurRadius: 10,
              offset: const Offset(0, 3),
            ),
          ],
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(
                    color: badgeBg,
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: Text(
                    badgeText,
                    style: GoogleFonts.outfit(
                      fontSize: 9,
                      fontWeight: FontWeight.w800,
                      color: badgeTextColor,
                      letterSpacing: 0.5,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: status == 'NORMAL' ? const Color(0xFF22C55E) : Colors.white,
                  ),
                ),
                const SizedBox(width: 4),
                Text(
                  'LIVE',
                  style: GoogleFonts.outfit(
                    fontSize: 9,
                    fontWeight: FontWeight.w700,
                    color: subtextColor,
                  ),
                ),
                const Spacer(),
                InkWell(
                  onTap: _toggleWeatherMinimized,
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: iconBoxColor,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          'Minimize',
                          style: GoogleFonts.outfit(
                            fontSize: 10,
                            fontWeight: FontWeight.w600,
                            color: textColor,
                          ),
                        ),
                        const SizedBox(width: 2),
                        Icon(Icons.keyboard_arrow_up_rounded, color: textColor, size: 16),
                      ],
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                ScaleTransition(
                  scale: _pulseAnimation,
                  child: Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: iconBoxColor,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(iconData, color: iconColor, size: 24),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        title,
                        style: GoogleFonts.outfit(
                          fontSize: 14,
                          fontWeight: FontWeight.w800,
                          color: textColor,
                          letterSpacing: -0.2,
                        ),
                      ),
                      Text(
                        message,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.outfit(
                          fontSize: 11,
                          fontWeight: FontWeight.w500,
                          color: subtextColor,
                          height: 1.25,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                Icon(Icons.access_time_rounded, size: 11, color: subtextColor),
                const SizedBox(width: 4),
                Text(
                  'Updated: Today • $updaterName',
                  style: GoogleFonts.outfit(
                    fontSize: 9.5,
                    fontWeight: FontWeight.w500,
                    color: subtextColor,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMapTab() {
    return Stack(
      children: [
        FlutterMap(
          mapController: _mapController,
          options: const MapOptions(
            initialCenter: _pozCenter,
            initialZoom: 13,
          ),
          children: [
            TileLayer(
              urlTemplate: _selectedMapType == 'satellite'
                  ? (_showLabels ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}' : 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}')
                  : _selectedMapType == 'terrain'
                      ? 'https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}'
                      : 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
              additionalOptions: const {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'},
            ),
            PolygonLayer(
              polygons: [
                ..._buildLiveFloodPolygons(),
                if (_showFloodOverlay && _floodZones.isEmpty)
                  Polygon(
                    points: const [
                      LatLng(16.1450, 120.5350),
                      LatLng(16.1360, 120.5550),
                      LatLng(16.1280, 120.5700),
                      LatLng(16.1320, 120.5750),
                      LatLng(16.1480, 120.5450),
                    ],
                    color: Colors.red.withValues(alpha: 0.25),
                    borderColor: Colors.red,
                    borderStrokeWidth: 2,
                  ),
                if (_showWaterOverlay)
                  Polygon(
                    points: const [
                      LatLng(16.1150, 120.5400),
                      LatLng(16.1150, 120.5550),
                      LatLng(16.1050, 120.5550),
                      LatLng(16.1050, 120.5400),
                    ],
                    color: Colors.blue.withValues(alpha: 0.18),
                    borderColor: Colors.blue,
                    borderStrokeWidth: 1.5,
                  ),
              ],
            ),
            MarkerLayer(markers: _buildMarkers()),
          ],
        ),
        // Persistent Weather Status Card (Permanently visible 24/7 on Main Dashboard)
        _buildPersistentWeatherCard(),
        // Search Pill
        Positioned(
          top: _isWeatherMinimized
              ? 64
              : ((_showBroadcastBanner && _latestBroadcast != null) ? 190 : 134),
          left: 16,
          right: 16,
          child: Container(
            height: 48,
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(24),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withValues(alpha: 0.1),
                  blurRadius: 8,
                  offset: const Offset(0, 2),
                )
              ],
            ),
            child: Row(
              children: [
                const SizedBox(width: 16),
                const Icon(Icons.search, color: Colors.grey),
                const SizedBox(width: 12),
                const Icon(Icons.location_on, color: Colors.red, size: 16),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    _currentAddress,
                    style: GoogleFonts.outfit(
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                      color: Colors.black87,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (_locationControls)
                  GestureDetector(
                    onTap: _getMyLocation,
                    child: const Icon(Icons.near_me, color: Colors.blue),
                  ),
                const SizedBox(width: 16),
              ],
            ),
          ),
        ),
        // Hazard map pills
        Positioned(
          top: (_showBroadcastBanner && _latestBroadcast != null) ? 236 : 152,
          left: 16,
          right: 16,
          child: Row(
            children: [
              _buildMapPill(
                icon: Icons.waves,
                label: _floodZones.isNotEmpty ? 'Floods (${_floodZones.length})' : 'Flood Map',
                isActive: _showFloodOverlay || _floodZones.isNotEmpty,
                activeColor: _floodZones.isNotEmpty ? Colors.red : Colors.blue,
                onTap: () {
                  if (_floodZones.isNotEmpty) {
                    final z = _floodZones[_floodFocusIdx % _floodZones.length];
                    _floodFocusIdx = (_floodFocusIdx + 1) % _floodZones.length;
                    if (z is Map) {
                      final lat = double.tryParse(z['center_lat']?.toString() ?? '');
                      final lng = double.tryParse(z['center_lng']?.toString() ?? '');
                      if (lat != null && lng != null) {
                        _animatedMapMove(LatLng(lat, lng), 16.0);
                      }
                      _showFloodZoneSheet(Map<String, dynamic>.from(z));
                    }
                  } else {
                    setState(() => _showFloodOverlay = !_showFloodOverlay);
                    if (_showFloodOverlay) {
                      _animatedMapMove(const LatLng(16.1400, 120.5550), 13.5);
                    }
                  }
                },
              ),
              const SizedBox(width: 8),
              _buildMapPill(
                icon: Icons.water,
                label: 'Water Levels',
                isActive: _showWaterOverlay,
                activeColor: Colors.blue,
                onTap: () {
                  setState(() => _showWaterOverlay = !_showWaterOverlay);
                  if (_showWaterOverlay) {
                    _animatedMapMove(const LatLng(16.1100, 120.5475), 14.0);
                  }
                },
              ),
              const Spacer(),
              GestureDetector(
                onTap: () => setState(() => _showMapTypeMenu = !_showMapTypeMenu),
                child: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: Colors.white,
                    shape: BoxShape.circle,
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: 0.1),
                        blurRadius: 4,
                        offset: const Offset(0, 2),
                      )
                    ],
                  ),
                  child: const Icon(Icons.layers, color: Colors.black87, size: 20),
                ),
              ),
            ],
          ),
        ),
        // Map Type Popup Menu
        if (_showMapTypeMenu)
          Positioned(
            top: (_showBroadcastBanner && _latestBroadcast != null) ? 284 : 200,
            right: 16,
            child: _buildMapTypePopup(),
          ),
        // Broadcast banner
        if (_showBroadcastBanner && _latestBroadcast != null)
          Positioned(
            top: 96,
            left: 16,
            right: 16,
            child: GestureDetector(
              onTap: () {
                final lat = double.tryParse(_latestBroadcast?['center_lat']?.toString() ?? '');
                final lng = double.tryParse(_latestBroadcast?['center_lng']?.toString() ?? '');
                if (lat != null && lng != null) {
                  _animatedMapMove(LatLng(lat, lng), 16.5);
                }
                setState(() => _showBroadcastBanner = false);
              },
              child: Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: _getBroadcastColor(
                      _latestBroadcast!['severity'] as String? ?? 'info'),
                  borderRadius: BorderRadius.circular(16),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: 0.2),
                      blurRadius: 12,
                    ),
                  ],
                ),
                child: Row(
                  children: [
                    const Icon(Icons.campaign_rounded,
                        color: Colors.white, size: 24),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _latestBroadcast!['title']?.toString() ??
                                'Emergency Alert',
                            style: GoogleFonts.outfit(
                              color: Colors.white,
                              fontWeight: FontWeight.w700,
                              fontSize: 15,
                            ),
                          ),
                          Text(
                            _latestBroadcast!['message']?.toString() ?? '',
                            style: GoogleFonts.outfit(
                                color: Colors.white70, fontSize: 12),
                            maxLines: 2,
                          ),
                        ],
                      ),
                    ),
                    const Icon(Icons.close, color: Colors.white70, size: 18),
                  ],
                ),
              ),
            ),
          ),
        // SOS FAB
        Positioned(
          bottom: 32,
          right: 20,
          child: Tooltip(
          message: 'Trigger Emergency SOS',
          child: GestureDetector(
            onTap: (_isTriggeringSos || _isConflictDialogOpen)
                ? null
                : () => _ensureAuthenticated(() {
                    _triggerSos();
                  }),
            child: AnimatedBuilder(
              animation: _pulseAnimation,
              builder: (context, child) {
                return SizedBox(
                  width: 120,
                  height: 120,
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      // Expanding wave 1
                      Container(
                        width: 80 + (40 * _pulseAnimation.value),
                        height: 80 + (40 * _pulseAnimation.value),
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          border: Border.all(
                            color: const Color(0xFFF44336).withValues(alpha: 1.0 - _pulseAnimation.value),
                            width: 2,
                          ),
                          color: const Color(0xFFF44336).withValues(alpha: (1.0 - _pulseAnimation.value) * 0.2),
                        ),
                      ),
                      // Inner Solid SOS Button
                      Container(
                        width: 80,
                        height: 80,
                        decoration: BoxDecoration(
                          color: const Color(0xFFF44336),
                          shape: BoxShape.circle,
                          boxShadow: [
                            BoxShadow(
                              color: const Color(0xFFF44336).withValues(alpha: 0.4),
                              blurRadius: 12,
                              offset: const Offset(0, 4),
                            ),
                          ],
                        ),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            const Icon(Icons.headset_mic_rounded, color: Colors.white, size: 30),
                            const SizedBox(height: 2),
                            Text(
                              'SOS',
                              style: GoogleFonts.outfit(
                                color: Colors.white,
                                fontSize: 14,
                                fontWeight: FontWeight.w900,
                                letterSpacing: 1.0,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                );
              }
            ),
          ),
          ),
        ),
      ],
    );
  }

  Widget _buildMapTypePopup() {
    Widget buildType(String type, String title, String tileUrl) {
      final isSelected = _selectedMapType == type;
      return GestureDetector(
        onTap: () async {
          setState(() {
            _selectedMapType = type;
            _showMapTypeMenu = false; // close the menu after selecting
          });
          // Save to API asynchronously
          if (_user != null) {
            try {
              final settings = Map<String, dynamic>.from(_user!.mapSettings ?? {});
              settings['map_type'] = type;
              final res = await ApiService.saveMapSettings({
                'user_id': _user!.id,
                ...settings,
              });
              if (res['success'] == true) {
                _user = _user!.copyWith(mapSettings: settings);
                ApiService.updateUserLocal(_user!.toJson());
              }
            } catch (e) {
              debugPrint('Failed to save map type: $e');
            }
          }
        },
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 70, // Slightly smaller for popup
              height: 70,
              padding: const EdgeInsets.all(3),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(18),
                border: isSelected ? Border.all(color: Colors.blue, width: 2) : Border.all(color: Colors.transparent, width: 2),
              ),
              child: Container(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(14),
                  image: DecorationImage(
                    image: NetworkImage(tileUrl),
                    fit: BoxFit.cover,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 6),
            Text(
              title,
              style: GoogleFonts.outfit(
                fontSize: 12,
                fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                color: isSelected ? Colors.blue : Colors.grey[600],
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      width: 280, // A fixed width for the popup
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.15),
            blurRadius: 10,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                'Map Type',
                style: GoogleFonts.outfit(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: Colors.black87,
                ),
              ),
              GestureDetector(
                onTap: () => setState(() => _showMapTypeMenu = false),
                child: Icon(Icons.close, color: Colors.grey[400], size: 20),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceEvenly,
            children: [
              buildType('default', 'Default', 'https://mt1.google.com/vt/lyrs=m&x=3421&y=1865&z=12'),
              buildType('satellite', 'Satellite', 'https://mt1.google.com/vt/lyrs=s&x=3421&y=1865&z=12'),
              buildType('terrain', 'Terrain', 'https://mt1.google.com/vt/lyrs=p&x=3421&y=1865&z=12'),
            ],
          ),
        ],
      ),
    );
  }

  void _showMapTypeDialog() {
    final settings = _user?.mapSettings ?? {};
    
    String capFirst(String? s) {
      if (s == null || s.isEmpty) return 'Default';
      return s[0].toUpperCase() + s.substring(1);
    }
    
    String mapType = capFirst(settings['map_type']);
    if (mapType == 'Default') mapType = 'Standard';
    if (!['Standard', 'Satellite', 'Terrain'].contains(mapType)) {
      mapType = 'Standard';
    }

    String navPref = settings['navigation_preference'] ?? 'Fastest Route';
    double notifRadius = (settings['notification_radius'] ?? 500).toDouble();
    double alertRadius = (settings['emergency_alert_radius'] ?? 1000).toDouble();
    bool liveLoc = settings['live_location'] == 1 || settings['live_location'] == true;
    bool gpsAccess = settings['gps_enabled'] == 1 || settings['gps_enabled'] == true || settings['gps_enabled'] == null;
    bool showLabels = settings['show_labels'] == 1 || settings['show_labels'] == true || settings['show_labels'] == null;
    bool showRoutes = settings['show_routes'] == 1 || settings['show_routes'] == true || settings['show_routes'] == null;
    bool showMarkers = settings['show_markers'] == 1 || settings['show_markers'] == true || settings['show_markers'] == null;
    bool locationControls = settings['location_controls'] == 1 || settings['location_controls'] == true || settings['location_controls'] == null;
    bool autoRefresh = settings['auto_refresh'] == 1 || settings['auto_refresh'] == true || settings['auto_refresh'] == null;
    bool isLoading = false;

    showDialog(
      context: context,
      barrierDismissible: !isLoading,
      builder: (context) {
        return StatefulBuilder(
          builder: (context, setStateDialog) {
            return Dialog(
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              backgroundColor: Colors.white,
              child: SingleChildScrollView(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Map Settings', style: GoogleFonts.outfit(fontWeight: FontWeight.w800, fontSize: 18)),
                      const SizedBox(height: 8),
                      Container(height: 2, width: double.infinity, color: const Color(0xFFF4B400)),
                      const SizedBox(height: 16),
                      Text('Map Type', style: GoogleFonts.outfit(fontWeight: FontWeight.w600, fontSize: 14)),
                      const SizedBox(height: 8),
                      _buildDialogDropdown(
                        mapType,
                        ['Standard', 'Satellite', 'Terrain'],
                        (v) {
                          if (v != null) setStateDialog(() => mapType = v);
                        },
                      ),
                      const SizedBox(height: 16),
                      Text('Navigation Preference', style: GoogleFonts.outfit(fontWeight: FontWeight.w600, fontSize: 14)),
                      const SizedBox(height: 8),
                      _buildDialogDropdown(
                        navPref,
                        ['Fastest Route', 'Shortest Route', 'Avoid Tolls'],
                        (v) {
                          if (v != null) setStateDialog(() => navPref = v);
                        },
                      ),
                      const SizedBox(height: 16),
                      Text('Notification Radius (Meters: ${notifRadius.toInt()})', style: GoogleFonts.outfit(fontWeight: FontWeight.w500, fontSize: 13)),
                      Slider(
                        value: notifRadius,
                        min: 0,
                        max: 2000,
                        activeColor: Colors.blue,
                        onChanged: (v) => setStateDialog(() => notifRadius = v),
                      ),
                      Text('Emergency Alert Radius (Meters: ${alertRadius.toInt()})', style: GoogleFonts.outfit(fontWeight: FontWeight.w500, fontSize: 13)),
                      Slider(
                        value: alertRadius,
                        min: 0,
                        max: 5000,
                        activeColor: Colors.blue,
                        onChanged: (v) => setStateDialog(() => alertRadius = v),
                      ),
                      const SizedBox(height: 8),
                      _buildCheckbox('Show Labels', showLabels, (v) => setStateDialog(() => showLabels = v ?? false)),
                      _buildCheckbox('Show Routes', showRoutes, (v) => setStateDialog(() => showRoutes = v ?? false)),
                      _buildCheckbox('Show Markers', showMarkers, (v) => setStateDialog(() => showMarkers = v ?? false)),
                      _buildCheckbox('Location Controls', locationControls, (v) => setStateDialog(() => locationControls = v ?? false)),
                      _buildCheckbox('Enable Live Location', liveLoc, (v) => setStateDialog(() => liveLoc = v ?? false)),
                      _buildCheckbox('Allow GPS Access', gpsAccess, (v) => setStateDialog(() => gpsAccess = v ?? false)),
                      _buildCheckbox('Auto-Refresh Map', autoRefresh, (v) => setStateDialog(() => autoRefresh = v ?? false)),
                      const SizedBox(height: 24),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          TextButton(
                            onPressed: isLoading ? null : () => Navigator.pop(context),
                            child: Text('Cancel', style: GoogleFonts.outfit(color: Colors.grey[600], fontWeight: FontWeight.w600)),
                          ),
                          const SizedBox(width: 8),
                          ElevatedButton(
                            onPressed: isLoading ? null : () async {
                              if (_user == null) return;
                              setStateDialog(() => isLoading = true);
                              try {
                                final mapData = {
                                  'user_id': _user!.id,
                                  'map_type': mapType == 'Standard' ? 'default' : mapType.toLowerCase(),
                                  'show_labels': showLabels ? 1 : 0,
                                  'show_routes': showRoutes ? 1 : 0,
                                  'show_markers': showMarkers ? 1 : 0,
                                  'location_controls': locationControls ? 1 : 0,
                                  'live_location': liveLoc ? 1 : 0,
                                  'gps_enabled': gpsAccess ? 1 : 0,
                                  'navigation_preference': navPref,
                                  'notification_radius': notifRadius.toInt(),
                                  'emergency_alert_radius': alertRadius.toInt(),
                                  'auto_refresh': autoRefresh ? 1 : 0,
                                };
                                final res = await ApiService.saveMapSettings(mapData);
                                if (res['success'] == true && mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Map settings saved!')));
                                  final updatedUser = _user!.copyWith(mapSettings: mapData);
                                  setState(() {
                                    _user = updatedUser;
                                    _selectedMapType = mapData['map_type'] as String? ?? 'default';
                                  });
                                  Navigator.pop(context);
                                } else {
                                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(res['message'] ?? 'Failed to save settings')));
                                }
                              } catch (e) {
                                ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: $e')));
                              } finally {
                                if (mounted) setStateDialog(() => isLoading = false);
                              }
                            },
                            style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFFF5A623),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                              elevation: 0,
                            ),
                            child: isLoading
                                ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                                : Text('Save', style: GoogleFonts.outfit(color: Colors.white, fontWeight: FontWeight.w600)),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
  }

  Widget _buildDialogDropdown(String value, List<String> items, Function(String?) onChanged) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: const Color(0xFFF0F2F5),
        borderRadius: BorderRadius.circular(8),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: value,
          isExpanded: true,
          items: items.map((e) => DropdownMenuItem(value: e, child: Text(e, style: GoogleFonts.outfit()))).toList(),
          onChanged: onChanged,
        ),
      ),
    );
  }

  Widget _buildCheckbox(String title, bool value, Function(bool?) onChanged) {
    return Row(
      children: [
        SizedBox(
          width: 24,
          height: 24,
          child: Checkbox(
            value: value,
            onChanged: onChanged,
            activeColor: const Color(0xFFF5A623),
          ),
        ),
        const SizedBox(width: 12),
        Text(title, style: GoogleFonts.outfit(fontSize: 14)),
      ],
    );
  }

  Widget _buildMapPill({
    required IconData icon,
    required String label,
    required bool isActive,
    required Color activeColor,
    required VoidCallback onTap,
  }) {
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 200),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        decoration: BoxDecoration(
          color: isActive ? activeColor.withValues(alpha: 0.15) : Colors.white,
          border: Border.all(
            color: isActive ? activeColor : Colors.transparent,
            width: 1.5,
          ),
          borderRadius: BorderRadius.circular(24),
          boxShadow: isActive ? [] : [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.1),
              blurRadius: 4,
              offset: const Offset(0, 2),
            )
          ],
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 16, color: isActive ? activeColor : Colors.grey[800]),
            const SizedBox(width: 6),
            Text(
              label,
              style: GoogleFonts.outfit(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: isActive ? activeColor : Colors.grey[800],
              ),
            ),
          ],
        ),
      ),
    );
  }

  bool _isTriggeringSos = false;
  bool _isConflictDialogOpen = false;
  DateTime? _lastSosTapTime;

  void _triggerSos() async {
    if (_user != null && !_user!.isIdApproved) {
      Navigator.pushAndRemoveUntil(
        context,
        MaterialPageRoute(builder: (_) => const IdVerificationScreen()),
        (_) => false,
      );
      return;
    }
    final now = DateTime.now();
    // 1. Debounce guard to prevent rapid repeated tap cascades
    if (_lastSosTapTime != null && now.difference(_lastSosTapTime!).inMilliseconds < 1200) {
      debugPrint('[SOS] Ignored tap: debouncing (< 1200ms)');
      return;
    }
    _lastSosTapTime = now;

    // 2. Lockout guard: ignore if already processing an SOS check or conflict dialog is open
    if (_isTriggeringSos || _isConflictDialogOpen) {
      debugPrint('[SOS] Ignored tap: SOS already processing or conflict dialog active');
      return;
    }
    setState(() => _isTriggeringSos = true);

    // 3. Check if there is already an active incident for this user
    if (_user != null) {
      try {
        final res = await ApiService.checkActiveIncident(_user!.id.toString());
        if (!mounted) {
          _isTriggeringSos = false;
          return;
        }

        final hasActive = res['success'] == true && (res['hasActive'] == true || res['active'] == true);
        final incident = res['incident'] as Map<String, dynamic>?;

        if (hasActive && incident != null && incident['status'] != 'draft' && incident['status'] != 'cancelled') {
          // Scenario B: Active emergency report found -> Show conflict dialog with explicit buttons
          // Keep _isTriggeringSos locked so additional taps are ignored while dialog is displaying
          _showConflictDialog(incident);
        } else {
          // Scenario A: No active report -> Proceed to normal emergency reporting flow
          setState(() => _isTriggeringSos = false);
          _navigateToChat(null);
        }
      } catch (e) {
        if (!mounted) return;
        setState(() => _isTriggeringSos = false);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Network error: Could not verify emergency status. Please try again.')),
        );
      }
    } else {
      setState(() => _isTriggeringSos = false);
      _navigateToChat(null);
    }
  }

  void _showConflictDialog(Map<String, dynamic>? activeIncident) {
    _isConflictDialogOpen = true;
    final dialogMountedAt = DateTime.now();
    bool isStartingNew = false;

    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (dialogCtx, setDialogState) => Dialog(
          backgroundColor: const Color(0xFFF6EDE5),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    const Icon(Icons.warning_rounded, color: Colors.orange, size: 26),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text('Active Emergency Report Found',
                          style: GoogleFonts.outfit(fontWeight: FontWeight.w800, fontSize: 18, color: Colors.black87),
                          textAlign: TextAlign.center),
                    ),
                    GestureDetector(
                      onTap: isStartingNew
                          ? null
                          : () {
                              _isConflictDialogOpen = false;
                              Navigator.pop(ctx);
                              if (mounted) setState(() => _isTriggeringSos = false);
                            },
                      child: Icon(Icons.close, color: isStartingNew ? Colors.grey[400] : Colors.grey, size: 26),
                    ),
                  ],
                ),
                Container(
                  height: 2,
                  color: const Color(0xFFF05628),
                  margin: const EdgeInsets.only(top: 10, bottom: 20),
                ),
                Builder(
                  builder: (_) {
                    final cat = activeIncident?['category']?.toString();
                    final hasCat = cat != null && cat.isNotEmpty && cat.toLowerCase() != 'draft';
                    final ticket = activeIncident?['ticketCode'] ?? activeIncident?['id'];
                    final promptText = hasCat
                        ? 'You have an active ${cat.toUpperCase()} emergency report${ticket != null ? ' ($ticket)' : ''} in progress. What would you like to do?'
                        : 'You already have an active emergency report. What would you like to do?';
                    return Text(
                      promptText,
                      style: GoogleFonts.outfit(fontSize: 14, color: Colors.black87),
                      textAlign: TextAlign.center,
                    );
                  },
                ),
                const SizedBox(height: 25),
                Row(
                  children: [
                    // START NEW ACTION
                    Expanded(
                      child: ElevatedButton(
                        onPressed: isStartingNew
                            ? null
                            : () async {
                                // Touch bleed-through guard: ignore taps within 500ms of dialog appearance
                                if (DateTime.now().difference(dialogMountedAt).inMilliseconds < 500) {
                                  debugPrint('[Dialog] Ignored tap bleed-through on START NEW (< 500ms)');
                                  return;
                                }

                                setDialogState(() => isStartingNew = true);
                                try {
                                  final pos = await LocationService.getCurrentPosition();
                                  final detectedLat = pos?.latitude ?? _myLocation?.latitude ?? 16.1086;
                                  final detectedLng = pos?.longitude ?? _myLocation?.longitude ?? 120.5424;
                                  final detectedBarangay = _resolvedBarangay ?? BarangayService.findPozorrubioBarangay(detectedLat, detectedLng)?.name;
                                  final payload = {
                                    'reporterId': _user?.id,
                                    'reporterPhone': _user?.phone,
                                    'lat': detectedLat,
                                    'lng': detectedLng,
                                    'barangay': detectedBarangay,
                                    'reporter': _user?.name,
                                    'createdAt': DateTime.now().millisecondsSinceEpoch,
                                    'forceNew': true
                                  };
                                  
                                  final res = await ApiService.createDraftIncident(payload);
                                  if (!mounted) return;
                                  if (res['success'] == true && res['incident'] != null) {
                                    _isConflictDialogOpen = false;
                                    setState(() => _isTriggeringSos = false);
                                    Navigator.pop(ctx);
                                    _loadData();
                                    _navigateToChat(null, res['incident']);
                                  } else {
                                    setDialogState(() => isStartingNew = false);
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      SnackBar(content: Text(res['error']?.toString() ?? 'Failed to cancel previous report and start new emergency. Please try again.')),
                                    );
                                  }
                                } catch (e) {
                                  setDialogState(() => isStartingNew = false);
                                  if (mounted) {
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      const SnackBar(content: Text('Network error: Could not cancel existing report. Please try again.')),
                                    );
                                  }
                                }
                              },
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFFE5E7EB),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                          elevation: 0,
                        ),
                        child: isStartingNew
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Color(0xFF222222)),
                              )
                            : Text('START NEW', style: GoogleFonts.outfit(color: const Color(0xFF222222), fontWeight: FontWeight.w800, fontSize: 14)),
                      ),
                    ),
                    const SizedBox(width: 10),
                    // EXPLICIT CONTINUE ACTION
                    Expanded(
                      child: ElevatedButton(
                        onPressed: isStartingNew
                            ? null
                            : () {
                                // Touch bleed-through guard: ignore taps within 500ms of dialog appearance
                                if (DateTime.now().difference(dialogMountedAt).inMilliseconds < 500) {
                                  debugPrint('[Dialog] Ignored tap bleed-through on CONTINUE (< 500ms)');
                                  return;
                                }

                                _isConflictDialogOpen = false;
                                setState(() => _isTriggeringSos = false);
                                final cat = activeIncident?['category']?.toString();
                                final hasCat = cat != null && cat.isNotEmpty && cat.toLowerCase() != 'draft';
                                Navigator.pop(ctx);
                                _navigateToChat(hasCat ? cat : null, activeIncident);
                              },
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFFF05628),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                          elevation: 0,
                        ),
                        child: Text('CONTINUE', style: GoogleFonts.outfit(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 14)),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    ).then((_) {
      _isConflictDialogOpen = false;
      if (mounted) setState(() => _isTriggeringSos = false);
    });
  }

  void _navigateToChat(String? category, [Map<String, dynamic>? activeIncident]) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => SosChatScreen(
          user: _user,
          initialCategory: category,
          activeIncident: activeIncident,
        ),
      ),
    ).then((_) {
      if (mounted) setState(() => _isTriggeringSos = false);
      _loadData();
    });
  }

  Widget _buildAlertsTab() {
    return _broadcasts.isEmpty
        ? Center(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(Icons.notifications_off,
                    size: 48, color: Colors.grey[400]),
                const SizedBox(height: 16),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 32),
                  child: Text(
                    'No active broadcast alerts received in this session yet.',
                    textAlign: TextAlign.center,
                    style: GoogleFonts.outfit(
                        color: Colors.grey[500], fontSize: 13),
                  ),
                ),
              ],
            ),
          )
        : ListView.builder(
            padding: const EdgeInsets.all(16),
            itemCount: _broadcasts.length,
            itemBuilder: (_, i) {
              final b = _broadcasts[i] as Map<String, dynamic>;
              final severity = b['severity'] as String? ?? 'info';
              return Container(
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border(
                    left: BorderSide(
                      color: _getBroadcastColor(severity),
                      width: 5,
                    ),
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: 0.05),
                      blurRadius: 10,
                    ),
                  ],
                ),
                child: ListTile(
                  leading: CircleAvatar(
                    backgroundColor:
                        _getBroadcastColor(severity).withValues(alpha: 0.15),
                    child: Icon(Icons.campaign_rounded,
                        color: _getBroadcastColor(severity)),
                  ),
                  title: Text(
                    b['title']?.toString() ?? 'Alert',
                    style: GoogleFonts.outfit(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    b['message']?.toString() ?? '',
                    style: GoogleFonts.outfit(
                        fontSize: 13, color: Colors.grey[600]),
                    maxLines: 2,
                  ),
                ),
              );
            },
          );
  }

  void _showAlertsSheet() {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) => Container(
        height: MediaQuery.of(context).size.height * 0.7,
        decoration: const BoxDecoration(
          color: Color(0xFFF7F8FA),
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
        child: Column(
          children: [
            Center(
              child: Container(
                margin: const EdgeInsets.only(top: 12),
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: Colors.grey[300],
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            Container(
              padding: const EdgeInsets.all(16),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('Alerts', style: GoogleFonts.outfit(fontSize: 18, fontWeight: FontWeight.bold)),
                  IconButton(icon: const Icon(Icons.close), onPressed: () => Navigator.pop(ctx)),
                ],
              ),
            ),
            Expanded(child: _buildAlertsTab()),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bool blockDashboard =
        _checkingTerms || !_termsAccepted || (_user != null && !_user!.isIdApproved);

    return PopScope(
      canPop: !blockDashboard,
      child: Stack(
        children: [
          AbsorbPointer(
            absorbing: blockDashboard,
            child: Scaffold(
              backgroundColor: Colors.white,
              appBar: AppBar(
                backgroundColor: Colors.white,
                surfaceTintColor: Colors.transparent,
                elevation: 0,
                titleSpacing: 16,
                title: Row(
                  children: [
                    Text('ALERTO -POZ',
                        style: GoogleFonts.outfit(fontWeight: FontWeight.w900, fontSize: 18, color: Colors.black)),
                    const SizedBox(width: 4),
                    const Icon(Icons.sensors, color: Color(0xFFFF5722), size: 22),
                  ],
                ),
                actions: [
                  IconButton(
                    icon: const Icon(Icons.history_rounded, color: Colors.black87),
                    onPressed: () {
                      _ensureAuthenticated(() {
                        showModalBottomSheet(
                          context: context,
                          backgroundColor: Colors.transparent,
                          isScrollControlled: true,
                          builder: (_) => SizedBox(
                            height: MediaQuery.of(context).size.height * 0.85,
                            child: HistoryScreen(user: _user!),
                          ),
                        );
                      });
                    },
                  ),
                  IconButton(
                    icon: Badge(
                      isLabelVisible: _broadcasts.isNotEmpty,
                      label: Text(_broadcasts.length.toString()),
                      child: const Icon(Icons.notifications_rounded, color: Colors.black87),
                    ),
                    onPressed: () {
                      if (blockDashboard) return;
                      _showAlertsSheet();
                    },
                  ),
                  const SizedBox(width: 8),
                  GestureDetector(
                    onTap: blockDashboard
                        ? null
                        : (_user == null
                            ? () {
                                Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                    builder: (_) => const LoginScreen(),
                                  ),
                                ).then((_) => _loadData());
                              }
                            : () {
                                Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                    builder: (_) => ProfileScreen(
                                      user: _user,
                                      onLogout: () async {
                                        await ApiService.clearSession();
                                        SocketService.disconnect();
                                        if (!mounted) return;
                                        Navigator.pushAndRemoveUntil(
                                          context,
                                          MaterialPageRoute(builder: (_) => const AuthGate()),
                                          (_) => false,
                                        );
                                      },
                                      onPickImage: _pickProfileImage,
                                      onUserUpdated: (updatedUser) {
                                        setState(() {
                                          _user = updatedUser;
                                          if (updatedUser.mapSettings != null && updatedUser.mapSettings!['map_type'] != null) {
                                            _selectedMapType = updatedUser.mapSettings!['map_type'];
                                          }
                                        });
                                        ApiService.updateUserLocal(updatedUser.toJson());
                                      },
                                    ),
                                  ),
                                );
                              }),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF1F5F9),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Text(
                        'PROFILE',
                        style: GoogleFonts.outfit(
                          fontWeight: FontWeight.w700,
                          fontSize: 12,
                          color: const Color(0xFF1E293B),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 16),
                ],
              ),
              body: _buildMapTab(),
            ),
          ),
          if (_checkingTerms)
            Positioned.fill(
              child: Material(
                color: Colors.black.withValues(alpha: 0.45),
                child: const Center(
                  child: CircularProgressIndicator(
                    color: Color(0xFFFF5722),
                  ),
                ),
              ),
            ),
          if (!_checkingTerms && !_termsAccepted)
            Positioned.fill(
              child: TermsAndConditionsModal(
                termsVersion: _requiredTermsVersion,
                effectiveDate: _termsEffectiveDate,
                isSubmitting: _submittingTerms,
                errorMessage: _termsError,
                onAccept: _handleAcceptTerms,
                onSignOut: _handleTermsSignOut,
                onRetryStatus: _checkTermsStatus,
              ),
            ),
        ],
      ),
    );
  }
}
