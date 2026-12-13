package com.brewguide.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.camera.core.TorchState;
import androidx.camera.view.LifecycleCameraController;
import androidx.camera.view.PreviewView;
import androidx.lifecycle.LifecycleOwner;
import java.util.Locale;

final class BeanCameraPreview extends FrameLayout {
    final PreviewView preview;
    private final float density;
    private final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path corner = new Path();
    private boolean hasTorch;

    BeanCameraPreview(Context context) {
        super(context);
        density = getResources().getDisplayMetrics().density;
        setBackgroundColor(Color.BLACK);
        setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View v, Outline outline) {
                outline.setRoundRect(0, 0, v.getWidth(), v.getHeight(), dp(24));
            }
        });
        setClipToOutline(true);
        preview = new PreviewView(context);
        preview.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
        preview.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        addView(preview, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT);
        stroke.setColor(0xccffffff);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(2);
        corner.moveTo(17, 40);
        corner.arcTo(17, 17, 39, 39, 180, 90, false);
        corner.lineTo(40, 17);
    }

    void showControls(LifecycleCameraController camera, LifecycleOwner owner) {
        TextView zoom = new TextView(getContext());
        zoom.setTextSize(12);
        zoom.setTextColor(Color.WHITE);
        LayoutParams text = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        text.bottomMargin = dp(16);
        addView(zoom, text);
        camera.getZoomState().observe(owner, state -> {
            float ratio = state.getZoomRatio();
            zoom.setText(Math.abs(ratio - 1f) < 0.01f ? "" : String.format(Locale.ROOT, "%.1fx", ratio));
        });
        hasTorch = camera.getCameraInfo() != null && camera.getCameraInfo().hasFlashUnit();
        invalidate();
        if (!hasTorch) return;
        Paint icon = new Paint(stroke);
        icon.setStrokeCap(Paint.Cap.ROUND);
        View torch = new View(getContext()) {
            @Override
            protected void onDraw(Canvas canvas) {
                canvas.save();
                canvas.scale(density, density);
                icon.setColor(isSelected() ? Color.BLACK : Color.WHITE);
                canvas.drawRoundRect(15, 12, 25, 16, 1, 1, icon);
                canvas.drawRoundRect(17, 16, 23, 28, 2, 2, icon);
                canvas.drawPoint(20, 21, icon);
                if (isSelected()) canvas.drawLine(12, 12, 28, 28, icon);
                canvas.restore();
            }
        };
        LayoutParams button = new LayoutParams(dp(40), dp(40), Gravity.TOP | Gravity.RIGHT);
        button.setMargins(0, dp(16), dp(16), 0);
        addView(torch, button);
        torch.setOnClickListener(v -> camera.enableTorch(!v.isSelected()));
        camera.getTorchState().observe(owner, state -> {
            boolean on = state == TorchState.ON;
            torch.setSelected(on);
            torch.setContentDescription(on ? "关闭闪光灯" : "打开闪光灯");
            GradientDrawable circle = new GradientDrawable();
            circle.setShape(GradientDrawable.OVAL);
            circle.setColor(on ? Color.WHITE : 0x73000000);
            torch.setBackground(circle);
        });
    }

    private int dp(int value) {
        return Math.round(value * density);
    }

    @Override
    protected void dispatchDraw(Canvas canvas) {
        super.dispatchDraw(canvas);
        canvas.save();
        canvas.scale(density, density);
        float mid = getWidth() / (2 * density);
        for (int i = 0; i < 4; i++) {
            if (i != 1 || !hasTorch) canvas.drawPath(corner, stroke);
            canvas.rotate(90, mid, mid);
        }
        canvas.restore();
    }
}
