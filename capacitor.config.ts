/**
 * SERS v8.2-S14 (`C-10`) — Capacitor Native Mobile Wrapper Configuration (iOS & Android).
 *
 * Wraps the Vite production bundle (`dist/public`) without requiring `@capacitor/cli`
 * to be installed in web CI (`pnpm check` / `pnpm build`), using a clean inline
 * CapacitorConfig interface compatible with Capacitor v6/v7.
 */

export interface SersCapacitorConfig {
  readonly appId: string;
  readonly appName: string;
  readonly webDir: string;
  readonly bundledWebRuntime?: boolean;
  readonly backgroundColor?: string;
  readonly server?: {
    readonly androidScheme?: "https" | "http";
    readonly iosScheme?: string;
    readonly hostname?: string;
    readonly cleartext?: boolean;
    readonly allowNavigation?: readonly string[];
  };
  readonly ios?: {
    readonly contentInset?: "automatic" | "scrollableAxes" | "never" | "always";
    readonly allowsLinkPreview?: boolean;
    readonly scrollEnabled?: boolean;
    readonly preferredContentMode?: "mobile" | "desktop" | "recommended";
    readonly scheme?: string;
  };
  readonly android?: {
    readonly allowMixedContent?: boolean;
    readonly captureInput?: boolean;
    readonly webContentsDebuggingEnabled?: boolean;
    readonly backgroundColor?: string;
  };
  readonly plugins?: {
    readonly SplashScreen?: {
      readonly launchShowDuration?: number;
      readonly launchAutoHide?: boolean;
      readonly backgroundColor?: string;
      readonly showSpinner?: boolean;
      readonly androidScaleType?: string;
    };
    readonly StatusBar?: {
      readonly style?: "DARK" | "LIGHT" | "DEFAULT";
      readonly backgroundColor?: string;
      readonly overlaysWebView?: boolean;
    };
    readonly Keyboard?: {
      readonly resize?: "body" | "ionic" | "native" | "none";
      readonly resizeOnFullScreen?: boolean;
    };
  };
}

const config: SersCapacitorConfig = {
  appId: "sa.sers.app",
  appName: "SERS - نظام التوثيق والأداء المدرسي",
  webDir: "dist/public",
  bundledWebRuntime: false,
  backgroundColor: "#063330",
  server: {
    androidScheme: "https",
    iosScheme: "https",
    hostname: "app.sers.sa",
    cleartext: false,
    allowNavigation: [
      "app.sers.sa",
      "*.sers.sa",
      "phet.colorado.edu",
    ],
  },
  ios: {
    contentInset: "automatic",
    allowsLinkPreview: false,
    scrollEnabled: true,
    preferredContentMode: "mobile",
    scheme: "SERS",
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    backgroundColor: "#063330",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: "#063330",
      showSpinner: false,
      androidScaleType: "CENTER_CROP",
    },
    StatusBar: {
      style: "LIGHT",
      backgroundColor: "#063330",
      overlaysWebView: false,
    },
    Keyboard: {
      resize: "body",
      resizeOnFullScreen: true,
    },
  },
};

export default config;
