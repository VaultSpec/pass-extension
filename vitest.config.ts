import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { dedupe: ['@noble/hashes', '@noble/curves', '@noble/post-quantum', 'hash-wasm', 'jsqr', 'react', 'react-dom', 'lucide-react', 'fflate', 'uqr'] },
  test: { environment: 'node', include: ['test/**/*.test.ts'] },
})
