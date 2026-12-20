import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {Canvas, makeImageFromView, type SkImage} from '@shopify/react-native-skia';
import {GlassSurface} from '@shayxo.dev/liquidglass-react-native';
import useThemeStore from '../../lib/zustand/themeStore';
import {isTV} from '../../lib/tv';
import {useM3Colors} from '../../theme/M3PaletteContext';
import {isLightHex} from '../../theme/seeds';

/**
 * Shared backdrop snapshot context for @shayxo.dev/liquidglass-react-native.
 * Captures the content behind floating glass surfaces (such as GlassTabBar)
 * using React Native Skia's makeImageFromView so the production refraction and
 * dispersion shaders render what is actually behind the glass.
 */
interface LiquidGlassBackdropValue {
  backdrop: SkImage | null;
  targetRef: React.RefObject<View | null>;
  refreshBackdrop: () => void;
}

const LiquidGlassBackdropContext = createContext<LiquidGlassBackdropValue | null>(
  null,
);

const supportsSkiaLiquidGlass = Platform.OS === 'android' && !isTV;

export function LiquidGlassBackdropProvider({
  children,
  targetRef,
}: {
  children: React.ReactNode;
  targetRef: React.RefObject<View | null>;
}) {
  const liquidGlassEnabled = useThemeStore(state => state.liquidGlassEnabled);
  const [backdrop, setBackdrop] = useState<SkImage | null>(null);
  const capturingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const captureNow = useCallback(async () => {
    if (!supportsSkiaLiquidGlass || !liquidGlassEnabled || capturingRef.current) {
      return;
    }
    if (!targetRef.current) {
      return;
    }
    capturingRef.current = true;
    try {
      const image = await makeImageFromView(targetRef);
      if (image) {
        setBackdrop(prev => {
          if (prev && typeof prev.dispose === 'function') {
            try {
              prev.dispose();
            } catch {
              // ignore double dispose
            }
          }
          return image;
        });
      }
    } catch {
      // Safe fallback when view isn't laid out yet or snapshot is unavailable
    } finally {
      capturingRef.current = false;
    }
  }, [liquidGlassEnabled, targetRef]);

  const refreshBackdrop = useCallback(() => {
    if (!supportsSkiaLiquidGlass || !liquidGlassEnabled) {
      return;
    }
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void captureNow();
    }, 120);
  }, [captureNow, liquidGlassEnabled]);

  useEffect(() => {
    if (!liquidGlassEnabled) {
      setBackdrop(prev => {
        if (prev && typeof prev.dispose === 'function') {
          try {
            prev.dispose();
          } catch {
            // ignore
          }
        }
        return null;
      });
      return;
    }
    refreshBackdrop();
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [liquidGlassEnabled, refreshBackdrop]);

  const value = useMemo<LiquidGlassBackdropValue>(
    () => ({backdrop, targetRef, refreshBackdrop}),
    [backdrop, refreshBackdrop, targetRef],
  );

  return (
    <LiquidGlassBackdropContext.Provider value={value}>
      {children}
    </LiquidGlassBackdropContext.Provider>
  );
}

export function useLiquidGlassBackdrop() {
  return useContext(LiquidGlassBackdropContext);
}

export interface LiquidGlassCanvasBackdropProps {
  /** Corner radius of the glass shape. */
  radius: number;
  /** Optional override for light/dark material. Defaults to current M3 theme. */
  dark?: boolean;
  /** 0..100 tint intensity. Defaults to 45 for dark, 55 for light. */
  tintAmount?: number;
  /** Optional sRGB tint `[r, g, b, a]` in 0..1. */
  tint?: [number, number, number, number];
  /** Measured iOS 27 overhead light `[0, -1]` by default. */
  light?: [number, number];
  /** Offset of this surface inside the captured backdrop snapshot. */
  x?: number;
  y?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Renders the @shayxo.dev/liquidglass-react-native SkSL GlassSurface shader
 * inside a Skia Canvas filling its parent container. Falls back silently to null
 * when no Skia backdrop snapshot is available yet or on non-Android platforms.
 */
export function LiquidGlassCanvasBackdrop({
  radius,
  dark,
  tintAmount,
  tint,
  light = [0, -1],
  x = 0,
  y = 0,
  style,
}: LiquidGlassCanvasBackdropProps) {
  const ctx = useLiquidGlassBackdrop();
  const colors = useM3Colors();
  const isLight = isLightHex(colors.background);
  const liquidGlassEnabled = useThemeStore(state => state.liquidGlassEnabled);
  const [size, setSize] = useState({width: 0, height: 0});

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const {width, height} = event.nativeEvent.layout;
    setSize(prev =>
      prev.width === width && prev.height === height ? prev : {width, height},
    );
  }, []);

  const resolvedDark = dark ?? !isLight;
  const resolvedTintAmount = tintAmount ?? (resolvedDark ? 45 : 55);

  if (!supportsSkiaLiquidGlass || !liquidGlassEnabled) {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      onLayout={handleLayout}
      style={[StyleSheet.absoluteFill, style]}>
      {ctx?.backdrop && size.width > 0 && size.height > 0 ? (
        <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
          <GlassSurface
            source={ctx.backdrop}
            x={x}
            y={y}
            width={size.width}
            height={size.height}
            radius={radius}
            dark={resolvedDark}
            tintAmount={resolvedTintAmount}
            tint={tint}
            light={light}
          />
        </Canvas>
      ) : null}
    </View>
  );
}

/**
 * Shared iOS 26/27 Liquid Glass surface tokens for menus, dialogs, cards, and
 * bars so every overlay shares the same specular rim, refraction tint, and depth.
 */
export function getLiquidGlassTokens(isLight: boolean) {
  return isLight
    ? {
        surface: 'rgba(255, 255, 255, 0.72)',
        surfaceBottom: 'rgba(242, 244, 250, 0.62)',
        surfaceElevated: 'rgba(255, 255, 255, 0.80)',
        border: 'rgba(255, 255, 255, 0.75)',
        borderSubtle: 'rgba(20, 20, 28, 0.10)',
        rimTop: 'rgba(255, 255, 255, 0.90)',
        selection: 'rgba(255, 255, 255, 0.58)',
        selectionBorder: 'rgba(255, 255, 255, 0.92)',
        shadowOpacity: 0.14,
      }
    : {
        surface: 'rgba(34, 36, 44, 0.52)',
        surfaceBottom: 'rgba(18, 20, 26, 0.58)',
        surfaceElevated: 'rgba(30, 32, 40, 0.72)',
        border: 'rgba(255, 255, 255, 0.18)',
        borderSubtle: 'rgba(255, 255, 255, 0.11)',
        rimTop: 'rgba(255, 255, 255, 0.30)',
        selection: 'rgba(255, 255, 255, 0.18)',
        selectionBorder: 'rgba(255, 255, 255, 0.28)',
        shadowOpacity: 0.48,
      };
}
