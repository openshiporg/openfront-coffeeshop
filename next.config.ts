import type { NextConfig } from 'next';
import { s3ForcePathStyle } from './features/keystone/lib/s3-storage';

const s3Hostname = process.env.S3_ENDPOINT ? process.env.S3_ENDPOINT.replace(/^https?:\/\//, '').replace(/:\d+$/, '') : '/';

const nextConfig: NextConfig = {
  reactCompiler: true,
  serverExternalPackages: ['graphql'],
  // Workaround since we diverged from Keystone reltionship and document views
  // typescript: {
  //   ignoreBuildErrors: true,
  // },
  experimental: {
    // Safari/WebKit refuses the 307 that this check sends when an _rsc value and its router headers disagree,
    // so every storefront tap became a full page reload (QA r1 #4, r2 #2). Railway serves straight from the app
    // with no shared CDN cache for the check to protect, and RSC responses still Vary on the router headers.
    validateRSCRequestHeaders: false,
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  // Stripe and PayPal stay registered on the old webhook URL; serve it from the reference route.
  async rewrites() {
    return [{ source: '/api/payment-providers/:providerId/webhook', destination: '/api/payment-webhooks/:providerId' }];
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        // Virtual-hosted buckets serve images from <bucket>.<endpoint host>
        hostname: s3ForcePathStyle(process.env.S3_ENDPOINT) ? s3Hostname : `${process.env.S3_BUCKET_NAME}.${s3Hostname}`,
        port: '',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
