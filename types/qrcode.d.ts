declare module "qrcode" {
  export type QRCodeModules = { size: number; data: Uint8Array };
  export function create(text: string, options?: Record<string, unknown>): { modules: QRCodeModules };
  export function toString(text: string, options?: Record<string, unknown>): Promise<string>;
  export function toDataURL(text: string, options?: Record<string, unknown>): Promise<string>;
  const QRCode: {
    create: typeof create;
    toString: typeof toString;
    toDataURL: typeof toDataURL;
  };
  export default QRCode;
}
