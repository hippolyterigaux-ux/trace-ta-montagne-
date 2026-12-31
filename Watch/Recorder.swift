import Foundation
import CoreLocation
import CoreMotion
import HealthKit
import WatchKit
import WatchConnectivity

/// Enregistre une session sur la montre : capteurs, détection des sauts, envoi à l'iPhone.
final class Recorder: NSObject, ObservableObject {
    @Published private(set) var isRecording = false
    @Published private(set) var jumps: [Jump] = []
    @Published private(set) var startDate: Date?
    @Published private(set) var message: String?
    @Published private(set) var lastSession: RideSession?
    @Published var sport = Sport.kite

    /// Vitesse GPS et coaching d'élan.
    @Published private(set) var speedKn = 0.0
    @Published private(set) var level = SpeedCoach.Level.slow
    @Published private(set) var lastTack: SpeedCoach.Tack?
    @Published private(set) var targetKn = 18.0

    private let location = CLLocationManager()
    private var coach = SpeedCoach(target: 18)
    private var maxSpeedKn = 0.0
    private var distance = 0.0
    private var lastFix: CLLocation?
    private var lastTrackTime = -10.0
    private var track: [TrackPoint] = []

    private let motion = CMMotionManager()
    private let altimeter = CMAltimeter()
    private let health = HKHealthStore()
    private var workout: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?

    /// File série : tout l'état des capteurs (tracker, firstTimestamp) n'est touché que depuis elle.
    private let sensors: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "rafale.sensors"
        queue.maxConcurrentOperationCount = 1
        return queue
    }()
    private var tracker = JumpTracker()
    private var firstTimestamp: TimeInterval?

    override init() {
        super.init()
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyBest
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
    }

    /// Hauteur minimale d'un saut, réglée dans le profil sur l'iPhone.
    private var minJumpHeight: Double {
        (WCSession.default.receivedApplicationContext["minJumpHeight"] as? Double) ?? 1.0
    }

    func start() {
        guard !isRecording else { return }
        guard motion.isDeviceMotionAvailable else {
            message = "Capteurs de mouvement indisponibles sur cette montre."
            return
        }
        health.requestAuthorization(toShare: [HKObjectType.workoutType()], read: []) { [weak self] _, _ in
            DispatchQueue.main.async { self?.begin() }
        }
    }

    private func begin() {
        message = nil
        jumps = []
        startDate = Date()
        isRecording = true

        // La séance d'entraînement garde l'app active, écran éteint et poignet baissé.
        let configuration = HKWorkoutConfiguration()
        configuration.activityType = sport == .kite ? .surfingSports : .waterSports
        configuration.locationType = .outdoor
        do {
            let session = try HKWorkoutSession(healthStore: health, configuration: configuration)
            let builder = session.associatedWorkoutBuilder()
            builder.dataSource = HKLiveWorkoutDataSource(healthStore: health, workoutConfiguration: configuration)
            session.startActivity(with: Date())
            builder.beginCollection(withStart: Date()) { _, _ in }
            workout = session
            self.builder = builder
        } catch {
            message = "Séance Santé indisponible : garde l'app à l'écran pendant la session."
        }

        coach = SpeedCoach(target: SpeedCoach.target(from: [], sport: sport))
        targetKn = coach.target
        speedKn = 0
        level = .slow
        lastTack = nil
        maxSpeedKn = 0
        distance = 0
        lastFix = nil
        lastTrackTime = -10
        track = []
        location.requestWhenInUseAuthorization()
        location.startUpdatingLocation()

        let minHeight = minJumpHeight
        sensors.addOperation { [weak self] in
            self?.tracker = JumpTracker(minHeight: minHeight)
            self?.firstTimestamp = nil
        }

        if CMAltimeter.isRelativeAltitudeAvailable() {
            altimeter.startRelativeAltitudeUpdates(to: sensors) { [weak self] data, _ in
                guard let self, let data else { return }
                self.tracker.barometer(data.relativeAltitude.doubleValue)
            }
        } else {
            message = "Baromètre indisponible : la hauteur des sauts ne peut pas être mesurée."
        }

        motion.deviceMotionUpdateInterval = 1.0 / 50
        motion.startDeviceMotionUpdates(to: sensors) { [weak self] data, _ in
            guard let self, let data else { return }
            // Accélération du rider projetée sur la verticale (la gravité pointe vers le bas).
            let g = data.gravity
            let a = data.userAcceleration
            let up = -(a.x * g.x + a.y * g.y + a.z * g.z) * 9.80665
            let origin = self.firstTimestamp ?? data.timestamp
            self.firstTimestamp = origin
            if let jump = self.tracker.motion(time: data.timestamp - origin, up: up) {
                DispatchQueue.main.async { self.record(jump) }
            }
        }
    }

    /// Complète un saut avec la vitesse d'élan et la position, puis met à jour l'objectif de vitesse.
    private func record(_ detected: Jump) {
        var jump = detected
        jump.takeoffSpeedKn = coach.speed(at: jump.time - 1)
        jump.latitude = lastFix?.coordinate.latitude
        jump.longitude = lastFix?.coordinate.longitude
        jumps.append(jump)
        coach.target = SpeedCoach.target(from: jumps, sport: sport)
        targetKn = coach.target
        WKInterfaceDevice.current().play(.success)
    }

    func stop() {
        guard isRecording, let start = startDate else { return }
        location.stopUpdatingLocation()
        motion.stopDeviceMotionUpdates()
        altimeter.stopRelativeAltitudeUpdates()
        let end = Date()
        workout?.end()
        if let builder {
            builder.endCollection(withEnd: end) { _, _ in
                builder.finishWorkout { _, _ in }
            }
        }
        workout = nil
        builder = nil
        isRecording = false

        let session = RideSession(start: start, duration: end.timeIntervalSince(start), sport: sport,
                                  source: .appleWatch, jumps: jumps,
                                  maxSpeedKn: maxSpeedKn > 0 ? maxSpeedKn : nil,
                                  distanceKm: distance > 0 ? distance / 1000 : nil, track: track)
        lastSession = session
        if let data = SessionCoding.encode(session), WCSession.default.activationState == .activated {
            // File d'attente gérée par le système : la session part dès que l'iPhone est joignable.
            WCSession.default.transferUserInfo(["session": data])
        } else {
            message = "iPhone injoignable : la session n'a pas pu être envoyée."
        }
    }

    /// Verrouille l'écran tactile contre les gouttes. Se déverrouille en tournant la couronne.
    func lockScreen() {
        WKInterfaceDevice.current().enableWaterLock()
    }
}

extension Recorder: WCSessionDelegate {
    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {}
}

extension Recorder: CLLocationManagerDelegate {
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard isRecording, let start = startDate else { return }
        for fix in locations where fix.horizontalAccuracy >= 0 && fix.horizontalAccuracy < 50 {
            let time = fix.timestamp.timeIntervalSince(start)
            let knots = max(0, fix.speed) * 1.943844
            coach.add(time: time, speedKn: knots, course: fix.course >= 0 ? fix.course : nil)
            maxSpeedKn = max(maxSpeedKn, knots)
            if let last = lastFix { distance += fix.distance(from: last) }
            lastFix = fix
            if time - lastTrackTime >= 5, track.count < 800 {
                lastTrackTime = time
                track.append(TrackPoint(lat: fix.coordinate.latitude, lon: fix.coordinate.longitude))
            }
        }
        speedKn = coach.currentSpeed
        level = coach.level
        lastTack = coach.lastTack
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}
