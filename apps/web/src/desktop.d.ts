interface DesktopBridge {
  backup(): Promise<string | undefined>;
  restore(): Promise<string | undefined>;
  backupNow(): Promise<string | undefined>;
  setKiosk(enabled: boolean): Promise<boolean>;
  setAutostart(enabled: boolean): Promise<boolean>;
  importLicense(): Promise<Record<string, unknown> | undefined>;
  installUpdate(): Promise<string | undefined>;
  status(): Promise<{ apiPort: number; dataDir: string; version: string }>;
}

interface Window {
  desktop?: DesktopBridge;
}
