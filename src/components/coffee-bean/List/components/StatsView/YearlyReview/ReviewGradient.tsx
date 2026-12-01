'use client';

import { useEffect, useEffectEvent, useRef } from 'react';
import {
  getShaderColorFromString,
  getShaderNoiseTexture,
  GrainGradientShapes,
  grainGradientFragmentShader,
  ShaderFitOptions,
  ShaderMount,
} from '@paper-design/shaders';

let texture: Promise<HTMLImageElement> | undefined;
function loadTexture() {
  if (!texture) {
    const image = getShaderNoiseTexture()!;
    texture = image
      .decode()
      .then(() => image)
      .catch(error => {
        texture = undefined;
        throw error;
      });
  }
  return texture;
}

function palette(colors: string[]) {
  return {
    u_colors: colors.map(getShaderColorFromString),
    u_colorsCount: colors.length,
    u_colorBack: getShaderColorFromString(colors[2]),
  };
}

export default function ReviewGradient({
  colors,
  speed,
  onReady,
}: {
  colors: string[];
  speed: number;
  onReady?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const mount = useRef<ShaderMount | null>(null);
  const currentPalette = useEffectEvent(() => palette(colors));
  const ready = useEffectEvent(() => onReady?.());

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let active = true;
    let frame = 0;
    async function initialize(element: HTMLDivElement) {
      try {
        const noise = await loadTexture();
        if (!active) return;
        mount.current = new ShaderMount(
          element,
          grainGradientFragmentShader,
          {
            ...currentPalette(),
            u_noiseTexture: noise,
            u_shape: GrainGradientShapes.wave,
            u_softness: 0.8,
            u_intensity: 0.5,
            u_noise: 0.08,
            u_fit: ShaderFitOptions.contain,
            u_scale: 2,
            u_rotation: 90,
            u_originX: 0.5,
            u_originY: 0.5,
            u_offsetX: 0,
            u_offsetY: 0,
            u_worldWidth: 0,
            u_worldHeight: 0,
          },
          undefined,
          speed
        );
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => ready());
        });
      } catch {
        if (!active) return;
        element.replaceChildren();
        ready();
      }
    }
    void initialize(element);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      mount.current?.dispose();
      mount.current = null;
    };
  }, [speed]);

  useEffect(() => {
    mount.current?.setUniforms(palette(colors));
  }, [colors]);

  return (
    <div
      ref={host}
      aria-hidden="true"
      className="pointer-events-none absolute! inset-0"
      style={{ background: `linear-gradient(135deg, ${colors.join(', ')})` }}
    />
  );
}
