package com.brewguide.app;

import android.Manifest;
import android.graphics.Bitmap;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageCapture;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.core.ImageProxy;
import androidx.camera.view.CameraController;
import androidx.camera.view.LifecycleCameraController;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(
    name = "BrewGuideBeanCamera",
    permissions = @Permission(alias = "camera", strings = {Manifest.permission.CAMERA}))
public final class BrewGuideBeanCameraPlugin extends Plugin {
    private final ExecutorService encoder = Executors.newSingleThreadExecutor();
    private BeanCameraPreview view;
    private LifecycleCameraController controller;
    private PluginCall opening;

    @PluginMethod
    public void start(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            close();
            opening = call;
            view = new BeanCameraPreview(getActivity());
            WebView web = getBridge().getWebView();
            ((ViewGroup) web.getParent()).addView(view, 1, 1);
            position(call);
            if (getPermissionState("camera") == PermissionState.GRANTED) {
                open(call);
            } else {
                requestPermissionForAlias("camera", call, "cameraPermission");
            }
        });
    }

    @PermissionCallback
    private void cameraPermission(PluginCall call) {
        if (opening != call) return;
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            fail("请允许访问相机");
            return;
        }
        open(call);
    }

    private void open(PluginCall call) {
        try {
            controller = new LifecycleCameraController(getActivity());
            controller.setEnabledUseCases(CameraController.IMAGE_CAPTURE);
            controller.setCameraSelector(CameraSelector.DEFAULT_BACK_CAMERA);
            controller.setTapToFocusEnabled(true);
            controller.setPinchToZoomEnabled(true);
            controller.bindToLifecycle(getActivity());
            view.preview.setController(controller);
            view.preview.getPreviewStreamState().observe(getActivity(), state -> {
                if (opening != call || state != PreviewView.StreamState.STREAMING) return;
                opening = null;
                view.showControls(controller, getActivity());
                call.resolve();
            });
            var initialized = controller.getInitializationFuture();
            initialized.addListener(() -> {
                if (opening != call) return;
                try {
                    initialized.get();
                } catch (Exception error) {
                    fail("无法打开后置相机");
                }
            }, ContextCompat.getMainExecutor(getActivity()));
        } catch (RuntimeException error) {
            fail("相机初始化失败");
        }
    }

    private void fail(String message) {
        if (opening != null) opening.reject(message);
        opening = null;
        close();
    }

    @PluginMethod
    public void layout(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (view != null) position(call);
            call.resolve();
        });
    }

    private void position(PluginCall call) {
        WebView web = getBridge().getWebView();
        float scale = (float) web.getWidth() / Math.max(1, call.getInt("viewportWidth", 1));
        int size = Math.round(call.getInt("size", 0) * scale);
        ViewGroup.LayoutParams params = view.getLayoutParams();
        if (params.width != size) {
            params.width = params.height = size;
            view.setLayoutParams(params);
        }
        view.setX(web.getX() + call.getInt("x", 0) * scale);
        view.setY(web.getY() + call.getInt("y", 0) * scale);
    }

    @PluginMethod
    public void capture(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (controller == null || opening != null) {
                call.reject("相机尚未准备好");
                return;
            }
            try {
                controller.takePicture(encoder, new ImageCapture.OnImageCapturedCallback() {
                    @Override
                    public void onCaptureSuccess(@NonNull ImageProxy photo) {
                        try (photo) {
                            JSObject result = new JSObject();
                            result.put("jpeg", squarePhoto(photo, call.getInt("maxEdge", 1600)));
                            call.resolve(result);
                        } catch (RuntimeException error) {
                            call.reject("无法处理拍摄的照片", error);
                        }
                    }

                    @Override
                    public void onError(@NonNull ImageCaptureException error) {
                        call.reject("拍照失败，请重试", error);
                    }
                });
            } catch (RuntimeException error) {
                call.reject("拍照失败，请重试", error);
            }
        });
    }

    // CameraX maps the PreviewView viewport to this crop rectangle in sensor coordinates.
    private static String squarePhoto(ImageProxy photo, int maxEdge) {
        Rect crop = photo.getCropRect();
        int size = Math.min(crop.width(), crop.height());
        float scale = Math.min(1f, (float) maxEdge / size);
        Matrix transform = new Matrix();
        transform.setScale(scale, scale);
        transform.postRotate(photo.getImageInfo().getRotationDegrees());
        Bitmap source = photo.toBitmap();
        Bitmap square = Bitmap.createBitmap(source, crop.centerX() - size / 2,
                crop.centerY() - size / 2, size, size, transform, true);
        if (source != square) source.recycle();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        square.compress(Bitmap.CompressFormat.JPEG, 92, bytes);
        square.recycle();
        return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            close();
            call.resolve();
        });
    }

    private void close() {
        if (opening != null) opening.reject("相机已关闭");
        opening = null;
        if (view != null) {
            view.preview.getPreviewStreamState().removeObservers(getActivity());
            view.preview.setController(null);
            if (view.getParent() instanceof ViewGroup parent) parent.removeView(view);
            view = null;
        }
        if (controller != null) {
            controller.getZoomState().removeObservers(getActivity());
            controller.getTorchState().removeObservers(getActivity());
            controller.unbind();
            controller = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        close();
        encoder.shutdown();
    }
}
