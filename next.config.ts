import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: ['192.168.20.26', 'localhost', 'pauls-macbook-neo.tail2714e4.ts.net'],
  serverExternalPackages: ['node-pty'],
};

export default nextConfig;
