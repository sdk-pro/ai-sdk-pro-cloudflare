import packageMetadata from "../package.json";

/** Public application version; the root package.json is the source of truth. */
export const APP_VERSION = packageMetadata.version;
