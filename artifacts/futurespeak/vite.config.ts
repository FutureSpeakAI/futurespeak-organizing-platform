import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const rawPort = process.env.PORT || "3000";

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH || "/";

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    tailwindcss(),
    {
      name:"public-editorial-metadata",
      apply:"serve",
      async transformIndexHtml(html,ctx){
        const match=ctx.originalUrl?.match(/^\/(?:news|community|initiatives|events)\/([a-zA-Z0-9_-]+)/);
        try{
          // Development-only server request through the shared reverse proxy.
          const response=await fetch(match?`http://localhost:80/api/public-meta/${encodeURIComponent(match[1])}`:"http://localhost:80/api/site");
          if(!response.ok)return html;
          const result=await response.json();
          const meta=match?result:{title:result.name,description:result.tagline,url:result.canonicalUrl,image:"",html:""};
          const esc=(s:string)=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
          return html.replace(/<title>.*?<\/title>/s,`<title>${esc(meta.title)}</title>`).replace(/<meta (?:name="(?:description|twitter:title|twitter:description)"|property="og:(?:title|description)") content="[^"]*" \/>/g,"").replace("</head>",`<meta name="description" content="${esc(meta.description)}"/><link rel="canonical" href="${esc(meta.url)}"/><meta property="og:title" content="${esc(meta.title)}"/><meta property="og:description" content="${esc(meta.description)}"/><meta property="og:url" content="${esc(meta.url)}"/>${meta.image?`<meta property="og:image" content="${esc(meta.image)}"/>`:""}<meta name="twitter:title" content="${esc(meta.title)}"/><meta name="twitter:description" content="${esc(meta.description)}"/></head>`).replace('<div id="root"></div>',`<div id="root">${meta.html||""}</div>`);
        }catch{return html;}
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
