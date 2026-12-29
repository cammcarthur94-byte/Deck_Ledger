export const FEATURES = {
  buylistEnabled: import.meta.env?.VITE_ENABLE_BUYLIST === 'true',
  usbCameraEnabled: import.meta.env?.VITE_ENABLE_USB_CAMERA === 'true',
} as const;
