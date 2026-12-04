#!/usr/bin/env python3
"""Print {"steps": N|null, "sleep": {"minutes": N}|null, "day": "YYYY-MM-DD", "stepsWeek": [N..], "sleepWeek": [min..]} for merging into the relay cache.
Uses ~/.oura/oura.py (runs it only; never reads its files). Always exits 0; fields are null if Oura hasn't synced.
Optional feeder helper only. Not started by shim.js, start.sh, or the Fly/Docker runtime.
The external CLI is not in this repo and must not be treated as part of deploy."""
import json, subprocess, os, datetime
from zoneinfo import ZoneInfo
OURA = os.path.expanduser('~/.oura/oura.py')
today = datetime.datetime.now(ZoneInfo('America/New_York')).date()
def q(ep, a, b):
    try:
        r = subprocess.run([OURA, ep, str(a), str(b)], capture_output=True, text=True, timeout=20)
        return json.loads(r.stdout).get('data') or []
    except Exception: return []
out = {'day': str(today), 'steps': None, 'sleep': None}
act = [d for d in q('daily_activity', today, today + datetime.timedelta(days=1)) if d.get('day') == str(today)]
if act and act[0].get('steps') is not None: out['steps'] = int(act[0]['steps'])
# Oura files last night's sleep under today's 'day'; sum all periods (main + naps) ending today
per = [p for p in q('sleep', today - datetime.timedelta(days=1), today + datetime.timedelta(days=1)) if p.get('day') == str(today) and p.get('total_sleep_duration')]
if per: out['sleep'] = {'minutes': round(sum(p['total_sleep_duration'] for p in per if p.get('type') in ('long_sleep', 'sleep')) / 60)}
# v35: 7-day history ending today, oldest->newest; dense (only days with data), max 7. Empty list if none.
d0 = today - datetime.timedelta(days=6)
days = [str(d0 + datetime.timedelta(days=i)) for i in range(7)]
sw = {d.get('day'): d.get('steps') for d in q('daily_activity', d0, today + datetime.timedelta(days=1))}
out['stepsWeek'] = [int(sw[d]) for d in days if sw.get(d) is not None]
sl = {}
for p in q('sleep', d0 - datetime.timedelta(days=1), today + datetime.timedelta(days=1)):
    if p.get('day') in days and p.get('type') in ('long_sleep', 'sleep') and p.get('total_sleep_duration'):
        sl[p['day']] = sl.get(p['day'], 0) + p['total_sleep_duration']
out['sleepWeek'] = [round(sl[d] / 60) for d in days if d in sl]
print(json.dumps(out))
