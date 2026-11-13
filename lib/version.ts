import packageInfo from '../package.json';

const {version} = packageInfo;

export const APP_VERSION = version;
export const APP_VERSION_LABEL = `V${version}`;
export const APP_USER_AGENT = `Mozilla/5.0 (compatible; TaproomInternal/${version})`;
