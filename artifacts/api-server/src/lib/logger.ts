import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";
/** Never log query credentials or bearer capabilities embedded in URL paths. */
export function safeRequestPath(url?:string){
  return url?.split("?")[0].replace(/(\/(?:reset-password|media-upload)\/)[^/]+/g,"$1[redacted]");
}

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
  ],
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});
