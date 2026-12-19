import nodemailer, { type Transporter } from "nodemailer";
import { DomainError } from "@kdsfac/domain";

export interface SmtpConfig {
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from?: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export class EmailService implements EmailSender {
  private readonly transporter?: Transporter;

  constructor(
    private readonly config: SmtpConfig,
    private readonly environment: "development" | "test" | "production",
  ) {
    if (config.host && config.from) {
      this.transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 60_000,
        ...(config.user && config.password
          ? { auth: { user: config.user, pass: config.password } }
          : {}),
      });
    }
  }

  async send(message: EmailMessage) {
    if (!this.transporter) {
      if (this.environment !== "production") {
        console.info("[KDSFAC development email]", {
          to: message.to,
          subject: message.subject,
        });
        return;
      }
      throw new DomainError(
        "EMAIL_UNAVAILABLE",
        "Email delivery is not configured",
        503,
      );
    }
    await this.transporter.sendMail({ from: this.config.from, ...message });
  }
}
