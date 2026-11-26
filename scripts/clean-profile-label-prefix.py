#!/usr/bin/env python3
"""Clean leading classification label prefixes from scenic_profiles field values.

Default mode is --dry-run (read-only statistics, no DB or backup writes).
Pass --apply to first back up local D1 to artifacts/profile-label-clean-20261118/before.sqlite,
strip leading '编辑建议：/官方资料摘要：/游客经验：' from static_json & experience_json field values
(keeping field classification untouched, and listing mid-field occurrences without modifying them),
and write artifacts/profile-label-clean-20261118/receipt.json.
"""
import argparse
import collections
import datetime
import json
from pathlib import Path
import re
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = ROOT / '.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite'
OUT_DIR = ROOT / 'artifacts/profile-label-clean-20261118'
DEFAULT_BACKUP = OUT_DIR / 'before.sqlite'
DEFAULT_RECEIPT = OUT_DIR / 'receipt.json'

STATIC_FIELDS = ['introduction', 'highlights', 'suggestedDuration', 'entrances', 'routes', 'suitability']
EXPERIENCE_FIELDS = ['altitude', 'seasonality', 'walkingIntensity', 'food', 'onTheGround']

LEADING_PREFIX_RE = re.compile(r'^\s*(?:编辑建议|官方资料摘要|游客经验)\s*[：:]\s*')
MID_LABEL_RE = re.compile(r'(?:编辑建议|官方资料摘要|游客经验)\s*[：:]')


def rel_or_str(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(ROOT.resolve()))
    except ValueError:
        return str(path)


def parse_args():
    parser = argparse.ArgumentParser(description='Clean leading label prefixes in scenic_profiles.')
    parser.add_argument('--db', type=Path, default=DEFAULT_DB, help='Path to local D1 SQLite database')
    parser.add_argument('--backup', type=Path, default=DEFAULT_BACKUP, help='Backup SQLite path (used with --apply)')
    parser.add_argument('--receipt', type=Path, default=DEFAULT_RECEIPT, help='Receipt JSON path (written with --apply)')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--dry-run', action='store_true', help='Only count and report without modifying DB (default)')
    group.add_argument('--apply', action='store_true', help='Back up DB, apply cleaning in a single transaction, and write receipt')
    return parser.parse_args()


def inspect_and_prepare(con: sqlite3.Connection):
    has_exp = any(r[1] == 'experience_json' for r in con.execute('PRAGMA table_info(scenic_profiles)'))
    cols = 'place_id, name, static_json, experience_json' if has_exp else 'place_id, name, static_json, NULL AS experience_json'
    rows = con.execute(f'SELECT {cols} FROM scenic_profiles ORDER BY place_id').fetchall()

    static_by_field = collections.Counter()
    experience_by_field = collections.Counter()
    mid_occurrences = []
    samples = []
    updates = []

    for row in rows:
        pid, name, static_raw, exp_raw = row[0], row[1], row[2], row[3]
        static_obj = json.loads(static_raw)
        exp_obj = json.loads(exp_raw) if exp_raw else None
        static_changed = False
        exp_changed = False

        for field in STATIC_FIELDS:
            entry = static_obj.get(field)
            if not isinstance(entry, dict) or not isinstance(entry.get('value'), str):
                continue
            before = entry['value']
            if LEADING_PREFIX_RE.match(before):
                after = LEADING_PREFIX_RE.sub('', before, count=1)
                entry['value'] = after
                static_changed = True
                static_by_field[field] += 1
                if len(samples) < 5:
                    samples.append({
                        'placeId': pid,
                        'name': name,
                        'layer': 'static',
                        'field': field,
                        'classification': entry.get('classification'),
                        'before': before,
                        'after': after,
                    })
                remainder = after
            else:
                remainder = before
            if MID_LABEL_RE.search(remainder):
                mid_occurrences.append({
                    'placeId': pid,
                    'name': name,
                    'layer': 'static',
                    'field': field,
                    'classification': entry.get('classification'),
                    'value': remainder,
                })

        if isinstance(exp_obj, dict):
            for field in EXPERIENCE_FIELDS:
                entry = exp_obj.get(field)
                if not isinstance(entry, dict) or not isinstance(entry.get('value'), str):
                    continue
                before = entry['value']
                if LEADING_PREFIX_RE.match(before):
                    after = LEADING_PREFIX_RE.sub('', before, count=1)
                    entry['value'] = after
                    exp_changed = True
                    experience_by_field[field] += 1
                    if len(samples) < 5:
                        samples.append({
                            'placeId': pid,
                            'name': name,
                            'layer': 'experience',
                            'field': field,
                            'classification': entry.get('classification'),
                            'before': before,
                            'after': after,
                        })
                    remainder = after
                else:
                    remainder = before
                if MID_LABEL_RE.search(remainder):
                    mid_occurrences.append({
                        'placeId': pid,
                        'name': name,
                        'layer': 'experience',
                        'field': field,
                        'classification': entry.get('classification'),
                        'value': remainder,
                    })

        if static_changed or exp_changed:
            updates.append((
                pid,
                json.dumps(static_obj, ensure_ascii=False) if static_changed else None,
                json.dumps(exp_obj, ensure_ascii=False) if exp_changed else None,
            ))

    return {
        'totalProfilesScanned': len(rows),
        'affectedProfilesCount': len(updates),
        'totalCleanedCount': sum(static_by_field.values()) + sum(experience_by_field.values()),
        'static': {
            'total': sum(static_by_field.values()),
            'byField': {k: static_by_field[k] for k in STATIC_FIELDS if static_by_field[k]},
        },
        'experience': {
            'total': sum(experience_by_field.values()),
            'byField': {k: experience_by_field[k] for k in EXPERIENCE_FIELDS if experience_by_field[k]},
        },
        'midFieldOccurrencesCount': len(mid_occurrences),
        'midFieldOccurrences': mid_occurrences,
        'samples': samples,
    }, updates


def main():
    args = parse_args()
    db_path = args.db.resolve()
    if not db_path.exists():
        raise SystemExit(f'数据库文件不存在: {db_path}')

    stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()

    if not args.apply:
        con = sqlite3.connect(f'file:{db_path}?mode=ro', uri=True)
        try:
            stats, _ = inspect_and_prepare(con)
        finally:
            con.close()
        report = {
            'mode': 'dry-run',
            'checkedAt': stamp,
            'database': rel_or_str(db_path),
            **stats,
        }
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return

    con = sqlite3.connect(db_path, timeout=30)
    con.execute('PRAGMA foreign_keys=ON')
    try:
        stats, updates = inspect_and_prepare(con)
        args.backup.parent.mkdir(parents=True, exist_ok=True)
        backup_created = False
        if not args.backup.exists():
            with sqlite3.connect(args.backup) as dst:
                con.backup(dst)
            backup_created = True

        with con:
            for pid, new_static, new_exp in updates:
                if new_static is not None and new_exp is not None:
                    con.execute(
                        'UPDATE scenic_profiles SET static_json=?, experience_json=? WHERE place_id=?',
                        (new_static, new_exp, pid),
                    )
                elif new_static is not None:
                    con.execute(
                        'UPDATE scenic_profiles SET static_json=? WHERE place_id=?',
                        (new_static, pid),
                    )
                elif new_exp is not None:
                    con.execute(
                        'UPDATE scenic_profiles SET experience_json=? WHERE place_id=?',
                        (new_exp, pid),
                    )

        post_stats, _ = inspect_and_prepare(con)
        if post_stats['totalCleanedCount'] != 0:
            raise RuntimeError(f"清洗后仍残留前缀: {post_stats['totalCleanedCount']}")
    finally:
        con.close()

    receipt = {
        'mode': 'apply',
        'appliedAt': stamp,
        'database': rel_or_str(db_path),
        'databaseBackup': rel_or_str(args.backup),
        'backupCreatedInThisRun': backup_created,
        **stats,
        'remainingLeadingPrefixAfterApply': post_stats['totalCleanedCount'],
    }
    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    args.receipt.write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(receipt, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
