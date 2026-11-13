import type { NextConfig } from "next";
import {captureBuildInfo,publicBuildEnvironment} from './scripts/build-info';
import {commonSecurityHeaders} from './lib/security-headers';

const buildInfo=captureBuildInfo(process.cwd(),process.env.APP_DEPLOYMENT_ENV);

const nextConfig: NextConfig = {
  distDir:process.env.TAPROOM_BUILD_DIR||'.next',
  env:publicBuildEnvironment(buildInfo),
  poweredByHeader:false,
  async headers(){return [{source:'/:path*',headers:commonSecurityHeaders}];},
  outputFileTracingIncludes:{'/api/supplier/statement/pdf':['./public/brand/*','./public/posters/fonts/adobe-heiti.woff'],'/api/procurement/settlements/*/pdf':['./public/brand/*','./public/posters/fonts/adobe-heiti.woff'],'/supplier':['./supplier-web/**/*'],'/supplier/login':['./supplier-web/**/*'],'/supplier/account':['./supplier-web/**/*']},
};

export default nextConfig;
