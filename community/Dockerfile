FROM node:24-bookworm AS build
WORKDIR /build
COPY package.json yarn.lock .yarnrc.yml ./
RUN corepack enable && YARN_ENABLE_SCRIPTS=false yarn install --immutable
COPY . .
ARG VITE_API_BASE_URL
# These are public client identifiers. Credentials belong in the API configuration.
ARG BOARDS_SIGN_IN_MODE=oidc
ARG VITE_MICROSOFT_SIGN_IN_ENABLED=false
ARG VITE_ENTRA_CLIENT_ID
ARG VITE_ENTRA_TENANT_ID=common
ARG VITE_API_SCOPE
ARG VITE_GOOGLE_SIGN_IN_ENABLED=false
ARG VITE_GOOGLE_CLIENT_ID
ARG VITE_DEPLOYMENT_ENVIRONMENT=development
ARG VITE_APPROVED_GOOGLE_CLIENT_ID
ARG VITE_APPROVED_TEST_GOOGLE_CLIENT_ID
ARG VITE_APPLE_SIGN_IN_ENABLED=false
RUN case "$BOARDS_SIGN_IN_MODE" in \
      oidc) ;; \
      direct) [ "$VITE_MICROSOFT_SIGN_IN_ENABLED" = true ] || [ "$VITE_GOOGLE_SIGN_IN_ENABLED" = true ] || [ "$VITE_APPLE_SIGN_IN_ENABLED" = true ] || exit 1 ;; \
      *) exit 1 ;; \
    esac && VITE_AUTH_MODE="$BOARDS_SIGN_IN_MODE" yarn build
RUN chmod -R a+rX /build/dist

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --chmod=0644 community/site.conf /etc/nginx/conf.d/default.conf
COPY --from=build /build/dist /usr/share/nginx/html
COPY --chmod=0644 ARTWORK.md /usr/share/nginx/html/
USER 101
RUN --network=none test -r /etc/nginx/conf.d/default.conf && test -r /usr/share/nginx/html/index.html
EXPOSE 8080
