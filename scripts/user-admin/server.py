"""Local, read-only account dashboard over the project's existing D1 SQLite DB."""
import argparse
import json
import sqlite3
import time
import webbrowser
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
PAGE = Path(__file__).with_name('index.html')


def database():
    candidates = []
    for path in (ROOT / '.wrangler/state/v3/d1').rglob('*.sqlite'):
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='accounts'").fetchone():
                candidates.append(path)
    if len(candidates) != 1:
        raise RuntimeError('无法唯一确定用户数据库，请使用 --database 指定实际运行的 SQLite 文件。')
    return candidates[0]


def limits():
    env = {}
    for line in (ROOT / '.dev.vars').read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            key, value = line.split('=', 1)
            env[key.strip()] = value.strip().strip('\"\'')
    result = {}
    for name, default in [('AGENT_REQUESTS_PER_DAY', 100), ('AGENT_TOKENS_PER_DAY', 500000), ('MAP_REQUESTS_PER_DAY', 3000), ('SEARCH_REQUESTS_PER_DAY', 200)]:
        try:
            value = float(env.get(name, default))
            result[name] = min(10000000, int(value)) if value >= 1 else default
        except (ValueError, OverflowError):
            result[name] = default
    return result


def snapshot(path):
    now = int(time.time() * 1000)
    day = ((now + 8 * 3600000) // 86400000) * 86400000 - 8 * 3600000
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute('BEGIN')
        users = [dict(row) for row in db.execute('''SELECT a.id,a.kind,a.display_name,a.phone_identity,a.created_at,c.username
            FROM accounts a LEFT JOIN account_credentials c ON c.user_id=a.id ORDER BY a.created_at DESC''')]
        login_rows = [dict(row) for row in db.execute('SELECT user_id,logged_in_at,source FROM account_login_events ORDER BY logged_in_at DESC')]
        jobs = [dict(row) for row in db.execute('SELECT user_id,status,created_at,total_tokens,metrics_json FROM agent_jobs')]
        counters = {r['key']: dict(r) for r in db.execute('SELECT key,count,expires_at FROM api_limits WHERE expires_at>?', (now,))}
    for user in users:
        identity = user.pop('phone_identity') or ''
        user['phone'] = identity.split(':', 1)[1] if identity.startswith(('sms:', 'development:1')) else None
        user['type'] = '调试账号' if identity == 'development:debug' else '模拟手机号' if identity.startswith('development:') else '正式手机号' if identity.startswith('sms:') else '游客' if user['kind'] == 'guest' else '旧账号 / 未绑手机'
        user['logins'] = [r for r in login_rows if r['user_id'] == user['id']]
        owned = [r for r in jobs if r['user_id'] == user['id']]
        user['requests'] = len(owned)
        user['todayRequests'] = sum(r['created_at'] >= day for r in owned)
        user['tokens'] = sum(r['total_tokens'] for r in owned)
        user['todayTokens'] = sum(r['total_tokens'] for r in owned if r['created_at'] >= day)
        user['decisionTokens'] = 0
        user['statuses'] = {status: sum(r['status'] == status for r in owned) for status in ['queued', 'running', 'completed', 'failed', 'cancelled']}
        user['lastActivity'] = max([r['created_at'] for r in owned] + [r['logged_in_at'] for r in user['logins']] + [0]) or None
        for job in owned:
            metrics = json.loads(job['metrics_json'] or '{}')
            user['decisionTokens'] += (metrics.get('decision') or {}).get('usage', {}).get('total_tokens', 0) or 0
        user['services'] = {service: counters.get(f'{service}:day:{user["id"]}') for service in ['map', 'search']}
    return {'users': users, 'limits': limits(), 'generatedAt': now, 'dayStart': day}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8790)
    parser.add_argument('--database', type=Path)
    parser.add_argument('--open-browser', action='store_true')
    args = parser.parse_args()
    path = args.database.resolve() if args.database else database()
    # Fail before opening the port if the login-history migration is missing.
    snapshot(path)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.headers.get('Host') not in {f'127.0.0.1:{args.port}', f'localhost:{args.port}'}:
                self.send_error(403)
                return
            route = urlsplit(self.path).path
            if route == '/':
                data, mime = PAGE.read_bytes(), 'text/html; charset=utf-8'
            elif route == '/api/users':
                try:
                    data, mime = json.dumps(snapshot(path), ensure_ascii=False).encode(), 'application/json; charset=utf-8'
                except Exception:
                    self.send_error(500, 'Cannot read account database')
                    return
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header('Content-Type', mime)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('X-Frame-Options', 'DENY')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    print(f'用户管理：http://127.0.0.1:{args.port} （仅本机访问）', flush=True)
    if args.open_browser:
        webbrowser.open(f'http://127.0.0.1:{args.port}')
    server.serve_forever()


if __name__ == '__main__':
    main()
