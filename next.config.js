/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    // Las fotos subidas tienen nombre único y no cambian: se optimizan una vez
    // y se guardan un mes (por defecto se rehacían cada 60 segundos)
    minimumCacheTTL: 60 * 60 * 24 * 30,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/**',
      },
    ],
  },
  experimental: {
    serverActions: {
      // Las server actions aceptan 1 MB por defecto: una foto de comprobante o
      // un certificado desde el celular pesa más y la subida fallaba en silencio
      bodySizeLimit: '15mb',
    },
  },
};

module.exports = nextConfig;
