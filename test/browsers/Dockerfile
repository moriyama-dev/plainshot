# The real Microsoft Edge and Google Chrome on a virtual display, so the
# end-to-end test can run in the browsers people actually use, with a window,
# without touching anybody's desktop.

FROM node:24-bookworm-slim AS node

FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

# Xvfb is the display, openbox the window manager (without one a window cannot
# be minimized), scrot takes pictures of the screen. The CJK fonts are there
# so that Japanese pages look the way they do on a desktop.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg \
      xvfb xauth openbox scrot \
      fonts-liberation fonts-noto-cjk \
 && curl -fsSL https://packages.microsoft.com/keys/microsoft.asc \
      | gpg --dearmor -o /usr/share/keyrings/microsoft-edge.gpg \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/microsoft-edge.gpg] https://packages.microsoft.com/repos/edge stable main" \
      > /etc/apt/sources.list.d/microsoft-edge.list \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub \
      | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
      > /etc/apt/sources.list.d/google-chrome.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends microsoft-edge-stable google-chrome-stable \
 && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY run-e2e.sh /usr/local/bin/run-e2e
RUN chmod 755 /usr/local/bin/run-e2e

WORKDIR /work
CMD ["run-e2e"]
