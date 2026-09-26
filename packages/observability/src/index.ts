export function log(
  level: "info" | "error",
  message: string,
  fields: Record<string, unknown> = {},
) {
  console.log(
    JSON.stringify({
      level,
      message,
      time: new Date().toISOString(),
      ...fields,
    }),
  );
}
