import AVFoundation
import Capacitor
import ImageIO
import UIKit

@objc(BrewGuideBeanCameraPlugin)
final class BrewGuideBeanCameraPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "BrewGuideBeanCameraPlugin"
    let jsName = "BrewGuideBeanCamera"
    let pluginMethods: [CAPPluginMethod] = ["start", "layout", "capture", "stop"].compactMap {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }

    private var preview: BeanCameraPreview?

    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let webView = self.webView else { call.reject("相机预览不可用"); return }
            self.preview?.close()
            let view = BeanCameraPreview()
            self.preview = view
            webView.addSubview(view)
            view.place(call)
            AVCaptureDevice.requestAccess(for: .video) { granted in
                DispatchQueue.main.async {
                    guard self.preview === view else { call.reject("相机已关闭"); return }
                    guard granted else { call.reject("请允许访问相机"); return }
                    view.open(call)
                }
            }
        }
    }

    @objc func layout(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.preview?.place(call)
            call.resolve()
        }
    }

    @objc func capture(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let preview = self.preview else { call.reject("相机已关闭"); return }
            preview.capture(call)
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.preview?.close()
            self.preview = nil
            call.resolve()
        }
    }
}

private final class BeanCameraPreview: UIView, AVCapturePhotoCaptureDelegate {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    private var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    private let session = AVCaptureSession()
    private let output = AVCapturePhotoOutput()
    private let queue = DispatchQueue(label: "com.chu3.brewguide.bean-camera")
    private var device: AVCaptureDevice?
    private var pending: CAPPluginCall?
    private let corners = CAShapeLayer()
    private let torch = UIButton(type: .custom)
    private let zoomLabel = UILabel()
    private var zoom: CGFloat = 1
    private var orientation: AVCaptureVideoOrientation = .portrait

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        clipsToBounds = true
        layer.cornerRadius = 24
        preview.videoGravity = .resizeAspectFill
        preview.session = session
        corners.lineWidth = 2
        corners.fillColor = nil
        corners.strokeColor = UIColor.white.withAlphaComponent(0.8).cgColor
        layer.addSublayer(corners)
        torch.isHidden = true
        torch.layer.cornerRadius = 20
        torch.addTarget(self, action: #selector(toggleTorch), for: .touchUpInside)
        setTorchAppearance(false)
        addSubview(torch)
        zoomLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        zoomLabel.textColor = .white
        zoomLabel.textAlignment = .center
        addSubview(zoomLabel)
        let tap = UITapGestureRecognizer(target: self, action: #selector(focus))
        tap.cancelsTouchesInView = false
        addGestureRecognizer(tap)
        addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(pinch)))
    }

    required init?(coder: NSCoder) { fatalError("Use init(frame:)") }

    func place(_ call: CAPPluginCall) {
        guard let parent = superview, let width = call.getInt("viewportWidth"), width > 0,
              let size = call.getInt("size"), let x = call.getInt("x"), let y = call.getInt("y") else { return }
        let scale = parent.bounds.width / CGFloat(width)
        frame = CGRect(x: x, y: y, width: size, height: size).applying(CGAffineTransform(scaleX: scale, y: scale))
        switch window?.windowScene?.interfaceOrientation {
        case .landscapeLeft: orientation = .landscapeLeft
        case .landscapeRight: orientation = .landscapeRight
        case .portraitUpsideDown: orientation = .portraitUpsideDown
        default: orientation = .portrait
        }
        preview.connection?.videoOrientation = orientation
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let edge = bounds.width
        torch.frame = CGRect(x: edge - 56, y: 16, width: 40, height: 40)
        zoomLabel.frame = CGRect(x: 0, y: edge - 34, width: edge, height: 18)
        let path = UIBezierPath()
        for index in 0..<4 where index != 1 || torch.isHidden {
            let corner = UIBezierPath()
            corner.move(to: CGPoint(x: 17, y: 40))
            corner.addArc(withCenter: CGPoint(x: 28, y: 28), radius: 11, startAngle: .pi, endAngle: .pi * 1.5, clockwise: true)
            corner.addLine(to: CGPoint(x: 40, y: 17))
            let mid = edge / 2
            corner.apply(CGAffineTransform(translationX: mid, y: mid).rotated(by: CGFloat(index) * .pi / 2).translatedBy(x: -mid, y: -mid))
            path.append(corner)
        }
        corners.path = path.cgPath
    }

    func open(_ call: CAPPluginCall) {
        queue.async { [self] in
            guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
                  let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else {
                call.reject("无法打开后置主摄"); return
            }
            session.sessionPreset = .photo
            session.addInput(input)
            guard session.canAddOutput(output) else { call.reject("无法初始化拍照"); return }
            session.addOutput(output)
            session.startRunning()
            DispatchQueue.main.async {
                guard self.superview != nil, self.session.isRunning else { call.reject("相机未启动"); return }
                self.device = camera
                self.preview.connection?.videoOrientation = self.orientation
                self.torch.isHidden = !camera.hasTorch
                self.setNeedsLayout()
                self.setFocus(CGPoint(x: 0.5, y: 0.5))
                call.resolve()
            }
        }
    }

    func close() {
        removeFromSuperview()
        pending?.reject("相机已关闭")
        pending = nil
        queue.async { [session] in session.stopRunning() }
    }

    @objc private func focus(_ tap: UITapGestureRecognizer) {
        let point = tap.location(in: self)
        if !torch.isHidden && torch.frame.contains(point) { return }
        setFocus(preview.captureDevicePointConverted(fromLayerPoint: point))
    }

    private func setFocus(_ point: CGPoint) {
        guard let device else { return }
        queue.async {
            guard (try? device.lockForConfiguration()) != nil else { return }
            defer { device.unlockForConfiguration() }
            if device.isFocusPointOfInterestSupported { device.focusPointOfInterest = point }
            if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
            if device.isExposurePointOfInterestSupported { device.exposurePointOfInterest = point }
            if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
        }
    }

    private func setTorchAppearance(_ on: Bool) {
        torch.isSelected = on
        torch.backgroundColor = on ? .white : .black.withAlphaComponent(0.45)
        torch.tintColor = on ? .black : .white
        torch.accessibilityLabel = on ? "关闭闪光灯" : "打开闪光灯"
        torch.setImage(UIImage(systemName: on ? "flashlight.off.fill" : "flashlight.on.fill"), for: .normal)
    }

    @objc private func toggleTorch() {
        guard let device else { return }
        let mode: AVCaptureDevice.TorchMode = torch.isSelected ? .off : .on
        queue.async { [weak self] in
            guard device.isTorchModeSupported(mode), (try? device.lockForConfiguration()) != nil else { return }
            device.torchMode = mode
            device.unlockForConfiguration()
            DispatchQueue.main.async { self?.setTorchAppearance(mode == .on) }
        }
    }

    @objc private func pinch(_ pinch: UIPinchGestureRecognizer) {
        guard let device else { return }
        zoom = min(max(1, zoom * pinch.scale), min(5, device.maxAvailableVideoZoomFactor))
        pinch.scale = 1
        zoomLabel.text = zoom > 1.01 ? String(format: "%.1fx", zoom) : nil
        queue.async { [zoom] in
            guard (try? device.lockForConfiguration()) != nil else { return }
            device.videoZoomFactor = zoom
            device.unlockForConfiguration()
        }
    }

    func capture(_ call: CAPPluginCall) {
        guard pending == nil, session.isRunning else { call.reject("相机尚未准备好"); return }
        pending = call
        output.connection(with: .video)?.videoOrientation = orientation
        let settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
        output.capturePhoto(with: settings, delegate: self)
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        DispatchQueue.main.async {
            guard let call = self.pending else { return }
            self.pending = nil
            self.queue.async {
                guard error == nil, let data = photo.fileDataRepresentation(),
                      let jpeg = Self.squarePhoto(data, maxEdge: call.getInt("maxEdge") ?? 1600) else {
                    call.reject("拍照失败，请重试"); return
                }
                call.resolve(["jpeg": jpeg.base64EncodedString()])
            }
        }
    }

    private static func squarePhoto(_ data: Data, maxEdge: Int) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: maxEdge * 4 / 3
              ] as CFDictionary) else { return nil }
        let edge = min(image.width, image.height, maxEdge)
        let rect = CGRect(x: (image.width-edge)/2, y: (image.height-edge)/2, width: edge, height: edge)
        guard let crop = image.cropping(to: rect) else { return nil }
        return UIImage(cgImage: crop).jpegData(compressionQuality: 0.92)
    }
}
