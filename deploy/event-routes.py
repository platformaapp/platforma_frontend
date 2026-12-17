"""Upgrade event routing and cache hashed Expo assets in an existing bind-mounted server config."""
from pathlib import Path
import re
import sys


def upgrade(current, reference):
    def block(location):
        start = reference.index('  location ' + location)
        end = reference.index('\n  }', start) + len('\n  }')
        return reference[start:end]

    if 'proxy_pass http://platforma_backend:3000/api/seo/events/;' not in current:
        current, count = re.subn(r'(?m)^[ \t]*location\s+\^~\s+/events/\s*\{\s*return\s+404;\s*\}',
                                 lambda _: block('^~ /events/ {'), current)
        if count != 1:
            raise ValueError('Не удалось определить правило /events/ в Nginx')
    if 'location = /event-template' not in current:
        anchor = '  location = /article-template {'
        if current.count(anchor) != 1 or 'listen 8080;' not in current:
            raise ValueError('Не найден внутренний сервер шаблонов Nginx')
        current = current.replace(anchor, block('= /event-template {') + '\n' + anchor)
    assets = '~ "^/(assets/|_expo/static/)'
    if assets not in current:
        anchor = '  location ^~ /events/ {'
        if current.count(anchor) != 1:
            raise ValueError('Не найден раздел событий в Nginx')
        current = current.replace(anchor, block(assets) + '\n' + anchor)
    jitsi_proxy = re.compile(r'(?m)^(  location / \{\n    proxy_pass http://host\.docker\.internal:8090;)')
    jitsi_home = block('= / {')
    if jitsi_home and jitsi_home not in current:
        current = jitsi_proxy.sub(lambda match: jitsi_home + '\n\n' + match[0], current, count=1)
    return current


if __name__ == '__main__':
    config = Path(sys.argv[1]).read_text()
    print(upgrade(config, Path(__file__).with_name('nginx.conf').read_text()), end='')
