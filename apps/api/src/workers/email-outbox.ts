import type { Database } from "@kdsfac/database";
import { log } from "@kdsfac/observability";
import type { EmailSender } from "../modules/notifications/email.js";

export async function deliverPendingEmails(db: Database, email: EmailSender) {
  const messages = await db.transaction((tx) =>
    db.rows(
      `WITH picked AS (
         SELECT id
         FROM platform_email_outbox
         WHERE sent_at IS NULL
           AND next_attempt_at <= now()
           AND (claimed_at IS NULL OR claimed_at < now() - interval '2 minutes')
         ORDER BY created_at
         LIMIT 20
         FOR UPDATE SKIP LOCKED
       )
       UPDATE platform_email_outbox AS outbox
       SET claimed_at=now(), attempts=outbox.attempts+1
       FROM picked
       WHERE outbox.id=picked.id
       RETURNING outbox.id,outbox.recipient,outbox.subject,outbox.text_body,outbox.attempts`,
      {},
      tx,
    ),
  );

  for (const message of messages) {
    try {
      await email.send({
        to: message.recipient,
        subject: message.subject,
        text: message.text_body,
      });
      await db.exec(
        "UPDATE platform_email_outbox SET sent_at=now(),claimed_at=NULL,last_error=NULL WHERE id=:id",
        { id: message.id },
      );
    } catch (error) {
      const delaySeconds = Math.min(3600, 15 * 2 ** (message.attempts - 1));
      await db.exec(
        "UPDATE platform_email_outbox SET claimed_at=NULL,next_attempt_at=now()+(:delay * interval '1 second'),last_error=:error WHERE id=:id",
        {
          id: message.id,
          delay: delaySeconds,
          error: "Email delivery failed",
        },
      );
      log("error", "Platform email delivery failed", {
        messageId: message.id,
        error: String(error),
      });
    }
  }
  return messages.length;
}
