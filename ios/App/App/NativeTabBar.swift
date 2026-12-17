import UIKit
import WebKit
import Capacitor

// The bottom tab bar, drawn natively on iOS 26+ so it gets real Liquid Glass
// (the glass bends what is behind it, which a web view cannot do). The web app
// stays in charge: it tells the bar where to sit, which tab is active and when
// to hide, and the bar reports taps back. See src/lib/nativeTabBar.ts.

/// Bridge view controller that adds RouGee's own native pieces.
class RougeeBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NativeTabBarPlugin())
        if #available(iOS 26.0, *) {
            // Set before any page script runs, so the web app can choose the
            // native bar on its first render instead of swapping later.
            let flag = WKUserScript(
                source: "window.__rougeeNativeTabBar = true;",
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
            webView?.configuration.userContentController.addUserScript(flag)
        }
    }
}

@objc(NativeTabBarPlugin)
public class NativeTabBarPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeTabBarPlugin"
    public let jsName = "NativeTabBar"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise)
    ]

    // Held as a plain UIView because GlassTabBar only exists on iOS 26+.
    private var barView: UIView?

    @objc func update(_ call: CAPPluginCall) {
        let visible = call.getBool("visible", false)
        let animated = call.getBool("animated", true)
        let frame = CGRect(
            x: CGFloat(call.getFloat("x", 0)),
            y: CGFloat(call.getFloat("y", 0)),
            width: CGFloat(call.getFloat("width", 0)),
            height: CGFloat(call.getFloat("height", 0))
        )
        let active = call.getString("active", "")
        let badge = call.getInt("badge", 0)
        let avatarURL = call.getString("avatarUrl", "")
        let labels = call.getObject("labels") ?? [:]

        DispatchQueue.main.async { [weak self] in
            guard #available(iOS 26.0, *), let self = self, let host = self.bridge?.webView else {
                call.resolve(["available": false])
                return
            }
            let bar = self.bar(in: host)
            for tab in GlassTabBar.Tab.allCases {
                if let label = labels[tab.rawValue] as? String {
                    bar.setLabel(label, for: tab)
                }
            }
            bar.apply(
                frame: frame,
                visible: visible,
                animated: animated,
                active: GlassTabBar.Tab(rawValue: active),
                badge: badge,
                avatarURL: avatarURL
            )
            call.resolve(["available": true])
        }
    }

    @available(iOS 26.0, *)
    private func bar(in host: UIView) -> GlassTabBar {
        if let existing = barView as? GlassTabBar {
            if existing.superview !== host {
                host.addSubview(existing)
            }
            return existing
        }
        let bar = GlassTabBar(frame: .zero)
        bar.onTap = { [weak self] tab in
            self?.notifyListeners("tap", data: ["tab": tab.rawValue])
        }
        bar.onLongPress = { [weak self] tab in
            self?.notifyListeners("longPress", data: ["tab": tab.rawValue])
        }
        host.addSubview(bar)
        barView = bar
        return bar
    }
}

@available(iOS 26.0, *)
final class GlassTabBar: UIView {
    enum Tab: String, CaseIterable {
        case home, explore, create, reels, profile
    }

    var onTap: ((Tab) -> Void)?
    var onLongPress: ((Tab) -> Void)?

    private let glass = UIVisualEffectView()
    private let thumb = UIView()
    private let stack = UIStackView()
    private var buttons: [Tab: UIButton] = [:]
    private let badgeLabel = UILabel()
    private let avatarView = UIImageView()
    private var active: Tab?
    private var avatarURL = ""
    private var avatarTask: URLSessionDataTask?
    private var shown = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        // The app is always dark; keep the glass and its icons in that mode.
        overrideUserInterfaceStyle = .dark
        isHidden = true

        let effect = UIGlassEffect(style: .clear)
        effect.isInteractive = true
        // A little smoke so white icons stay readable over bright photos.
        effect.tintColor = UIColor(white: 0.08, alpha: 0.22)
        glass.effect = effect
        glass.cornerConfiguration = .capsule()
        addSubview(glass)

        thumb.backgroundColor = UIColor(white: 1, alpha: 0.2)
        thumb.isUserInteractionEnabled = false
        thumb.alpha = 0
        thumb.layer.cornerCurve = .continuous
        glass.contentView.addSubview(thumb)

        stack.axis = .horizontal
        stack.distribution = .fillEqually
        stack.alignment = .fill
        glass.contentView.addSubview(stack)
        glass.contentView.isUserInteractionEnabled = true

        for tab in Tab.allCases {
            let button = UIButton(type: .system)
            button.tintColor = .white
            button.accessibilityLabel = tab.rawValue.capitalized
            button.layer.shadowColor = UIColor.black.cgColor
            button.layer.shadowOpacity = 0.45
            button.layer.shadowRadius = 1.5
            button.layer.shadowOffset = CGSize(width: 0, height: 1)
            button.setImage(icon(for: tab, active: false), for: .normal)
            button.addAction(UIAction { [weak self] _ in self?.tapped(tab) }, for: .touchUpInside)
            buttons[tab] = button
            stack.addArrangedSubview(button)
        }

        if let profile = buttons[.profile] {
            avatarView.contentMode = .scaleAspectFill
            avatarView.clipsToBounds = true
            avatarView.isHidden = true
            profile.addSubview(avatarView)
            // Hold the profile tab to switch accounts.
            let hold = UILongPressGestureRecognizer(target: self, action: #selector(heldProfile(_:)))
            hold.minimumPressDuration = 0.45
            profile.addGestureRecognizer(hold)
        }

        if let home = buttons[.home] {
            badgeLabel.backgroundColor = UIColor(red: 0.576, green: 0.2, blue: 0.918, alpha: 1)
            badgeLabel.textColor = .white
            badgeLabel.font = .systemFont(ofSize: 10, weight: .bold)
            badgeLabel.textAlignment = .center
            badgeLabel.clipsToBounds = true
            badgeLabel.isHidden = true
            home.addSubview(badgeLabel)
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: State from the web app

    func setLabel(_ label: String, for tab: Tab) {
        buttons[tab]?.accessibilityLabel = label
    }

    func apply(frame: CGRect, visible: Bool, animated: Bool, active: Tab?, badge: Int, avatarURL: String) {
        if frame.width > 0, frame.height > 0 {
            // bounds + center, because the bar may be mid-slide (transformed).
            bounds = CGRect(origin: .zero, size: frame.size)
            center = CGPoint(x: frame.midX, y: frame.midY)
        }
        setBadge(badge)
        loadAvatar(avatarURL)
        setActive(active, animated: animated && shown)
        setShown(visible && bounds.width > 0, animated: animated)
    }

    private func setActive(_ tab: Tab?, animated: Bool) {
        let changed = tab != active
        active = tab
        for (key, button) in buttons where key != .profile || avatarView.isHidden {
            button.setImage(icon(for: key, active: key == tab), for: .normal)
        }
        layoutIfNeeded()
        placeThumb(animated: animated && changed)
    }

    private func setBadge(_ count: Int) {
        badgeLabel.isHidden = count <= 0
        badgeLabel.text = count > 99 ? "99+" : "\(count)"
        setNeedsLayout()
    }

    private func setShown(_ show: Bool, animated: Bool) {
        guard show != shown else { return }
        shown = show
        isUserInteractionEnabled = show
        // Slide rather than fade: glass does not render correctly when faded.
        let drop = (superview?.bounds.height ?? 1000) - frame.minY + 24
        let away = CGAffineTransform(translationX: 0, y: max(drop, bounds.height * 2))
        if show {
            if isHidden {
                transform = away
                isHidden = false
            }
            guard animated else {
                transform = .identity
                return
            }
            UIView.animate(
                withDuration: 0.42,
                delay: 0,
                usingSpringWithDamping: 0.82,
                initialSpringVelocity: 0.4,
                options: [.beginFromCurrentState, .allowUserInteraction],
                animations: { self.transform = .identity },
                completion: nil
            )
        } else {
            guard animated else {
                layer.removeAllAnimations()
                transform = away
                isHidden = true
                return
            }
            UIView.animate(
                withDuration: 0.28,
                delay: 0,
                options: [.beginFromCurrentState, .curveEaseIn],
                animations: { self.transform = away },
                completion: { _ in
                    if !self.shown {
                        self.isHidden = true
                    }
                }
            )
        }
    }

    // MARK: Layout

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = bounds
        stack.frame = bounds.insetBy(dx: 6, dy: 0)
        stack.layoutIfNeeded()

        if let profile = buttons[.profile] {
            let side: CGFloat = 28
            avatarView.frame = CGRect(
                x: (profile.bounds.width - side) / 2,
                y: (profile.bounds.height - side) / 2,
                width: side,
                height: side
            )
            avatarView.layer.cornerRadius = side / 2
        }

        if let home = buttons[.home] {
            let text = badgeLabel.text ?? ""
            let width = max(18, badgeLabel.font.pointSize * 0.62 * CGFloat(text.count) + 10)
            badgeLabel.frame = CGRect(
                x: home.bounds.midX + 4,
                y: home.bounds.midY - 20,
                width: width,
                height: 18
            )
            badgeLabel.layer.cornerRadius = 9
        }

        placeThumb(animated: false)
    }

    private func placeThumb(animated: Bool) {
        guard let tab = active, let button = buttons[tab], bounds.height > 0 else {
            thumb.alpha = 0
            return
        }
        let slot = button.convert(button.bounds, to: glass.contentView)
        let height = min(48, bounds.height - 12)
        let target = CGRect(x: slot.minX, y: (bounds.height - height) / 2, width: slot.width, height: height)
        thumb.layer.cornerRadius = height / 2
        if animated && thumb.alpha > 0 {
            UIView.animate(
                withDuration: 0.38,
                delay: 0,
                usingSpringWithDamping: 0.78,
                initialSpringVelocity: 0.5,
                options: [.beginFromCurrentState, .allowUserInteraction],
                animations: { self.thumb.frame = target },
                completion: nil
            )
        } else {
            thumb.frame = target
        }
        thumb.alpha = 1
    }

    // MARK: Icons

    private func icon(for tab: Tab, active: Bool) -> UIImage? {
        let weight: UIImage.SymbolWeight = active ? .semibold : .regular
        switch tab {
        case .home:
            return symbol(active ? "house.fill" : "house", size: 21, weight: weight)
        case .explore:
            return symbol("magnifyingglass", size: 21, weight: weight)
        case .create:
            return symbol("plus.circle", size: 26, weight: .regular)
        case .reels:
            return symbol("film", size: 21, weight: weight)
        case .profile:
            return symbol("person.crop.circle.fill", size: 26, weight: .regular)
        }
    }

    private func symbol(_ name: String, size: CGFloat, weight: UIImage.SymbolWeight) -> UIImage? {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: weight))
    }

    private func loadAvatar(_ urlString: String) {
        guard urlString != avatarURL else { return }
        avatarURL = urlString
        avatarTask?.cancel()
        avatarTask = nil
        guard let url = URL(string: urlString), url.scheme == "https" || url.scheme == "http" else {
            setAvatar(nil)
            return
        }
        let task = URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data = data, let image = UIImage(data: data) else { return }
            DispatchQueue.main.async {
                guard let self = self, self.avatarURL == urlString else { return }
                self.setAvatar(image)
            }
        }
        avatarTask = task
        task.resume()
    }

    private func setAvatar(_ image: UIImage?) {
        avatarView.image = image
        avatarView.isHidden = image == nil
        // The photo replaces the placeholder symbol.
        buttons[.profile]?.setImage(image == nil ? icon(for: .profile, active: active == .profile) : nil, for: .normal)
    }

    // MARK: Touches

    private func tapped(_ tab: Tab) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        onTap?(tab)
    }

    @objc private func heldProfile(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began else { return }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        onLongPress?(.profile)
    }
}
