import { defineConfig } from 'orval';

// Run with the server up: `npm run api:gen`. Output is generated — don't edit it.
export default defineConfig({
  api: {
    input: process.env.OPENAPI_URL ?? 'http://localhost:3000/api/docs-json',
    output: {
      target: './src/api/generated.ts',
      client: 'react-query',
      httpClient: 'fetch',
      override: {
        mutator: { path: './src/api/fetcher.ts', name: 'fetcher' },
        // Return the parsed body, not { data, status, headers }: errors throw ApiError instead.
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
});
