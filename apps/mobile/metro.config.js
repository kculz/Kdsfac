import { getDefaultConfig } from "expo/metro-config.js";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const config = getDefaultConfig(dirname(fileURLToPath(import.meta.url)));

config.resolver.resolveRequest = (context, moduleName, platform) => {
  try {
    return context.resolveRequest(context, moduleName, platform);
  } catch (error) {
    if (!moduleName.endsWith(".js")) throw error;
    return context.resolveRequest(context, moduleName.slice(0, -3), platform);
  }
};

export default config;
