# Serves the static app (src/) with nginx. Nothing is built: the app is plain
# HTML + ES modules, exactly what Firebase Hosting serves.
FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY src/ /usr/share/nginx/html/
EXPOSE 80
