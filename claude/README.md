`anthropic.js` is the official Anthropic library for JavaScript, `@anthropic-ai/sdk` 1.25.0, bundled for browsers with esbuild. Licenses are in `LICENSE`. To rebuild:

    npm install @anthropic-ai/sdk@1.25.0 esbuild
    echo "export { default, APIError, APIConnectionError, APIConnectionTimeoutError, AuthenticationError, PermissionDeniedError, RateLimitError, NotFoundError, BadRequestError } from '@anthropic-ai/sdk';" > entry.js
    npx esbuild entry.js --bundle --format=esm --platform=browser --minify --target=chrome110 --legal-comments=none --outfile=anthropic.js
