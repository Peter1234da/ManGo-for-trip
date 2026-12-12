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
        logins = {}
        for row in db.execute('SELECT user_id,logged_in_at,source FROM account_login_events ORDER BY logged_in_at DESC'):
            logins.setdefault(row['user_id'], []).append(dict(row))
        # Aggregate before joining. Multiple usage rows must not multiply the
        # job count or the number of logins, even for users with no chat jobs.
        jobs = {}
        for row in db.execute('''SELECT user_id, status, COUNT(*) AS requests, MAX(created_at) AS latest,
            SUM(created_at >= :day AND created_at < :end) AS today_requests,
            SUM(total_tokens) AS tokens,
            SUM(CASE WHEN created_at >= :day AND created_at < :end THEN total_tokens ELSE 0 END) AS today_tokens,
            SUM(CASE WHEN json_valid(metrics_json) THEN json_extract(metrics_json,'$.decision.usage.total_tokens') END) AS decision,
            SUM(CASE WHEN json_valid(metrics_json) THEN json_extract(metrics_json,'$.unknownUsageCalls') END) AS unknown_calls
            FROM agent_jobs GROUP BY user_id, status''', {'day': day, 'end': day + 86400000}):
            jobs.setdefault(row['user_id'], []).append(row)
        standalone = {row['user_id']: dict(row) for row in db.execute('''SELECT user_id, MAX(updated_at) AS latest,
            SUM(total_tokens) AS tokens, SUM(unknown_calls) AS unknown_calls,
            SUM(CASE WHEN day_start=? THEN total_tokens ELSE 0 END) AS today_tokens
            FROM standalone_model_usage GROUP BY user_id''', (day,))}
        counters = {r['key']: dict(r) for r in db.execute('SELECT key,count,expires_at FROM api_limits WHERE expires_at>?', (now,))}
    for user in users:
        identity = user.pop('phone_identity') or ''
        user['phone'] = identity.split(':', 1)[1] if identity.startswith(('sms:', 'development:1')) else None
        user['type'] = '调试账号' if identity == 'development:debug' else '模拟手机号' if identity.startswith('development:') else '正式手机号' if identity.startswith('sms:') else '游客' if user['kind'] == 'guest' else '旧账号 / 未绑手机'
        uid = user['id']
        user['logins'] = logins.get(uid, [])
        owned, extra = jobs.get(uid, []), standalone.get(uid, {})
        user['requests'] = sum(r['requests'] for r in owned)
        user['todayRequests'] = sum(r['today_requests'] for r in owned)
        user['tokens'] = sum(r['tokens'] for r in owned) + extra.get('tokens', 0)
        user['todayTokens'] = sum(r['today_tokens'] for r in owned) + extra.get('today_tokens', 0)
        user['unknownCalls'] = sum(r['unknown_calls'] or 0 for r in owned) + extra.get('unknown_calls', 0)
        user['decisionTokens'] = sum(r['decision'] or 0 for r in owned)
        user['statuses'] = dict.fromkeys(['queued', 'running', 'completed', 'failed', 'cancelled'], 0)
        user['statuses'].update({r['status']: r['requests'] for r in owned})
        user['lastActivity'] = max([r['latest'] for r in owned] + [extra.get('latest', 0),
            user['logins'][0]['logged_in_at'] if user['logins'] else 0]) or None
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
