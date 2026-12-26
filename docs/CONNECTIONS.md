# What Atmos connects to

Atmos has no telemetry, analytics or accounts. This is what it connects to
without you asking:

| When | Where | What for |
|---|---|---|
| 5 seconds after it starts, then twice a day | GitHub | Is there a newer Atmos, or newer extensions? A newer Atmos is downloaded too, unless you turn off "Update Atmos automatically" |
| The screen is locked, if you set a place in Location | Open-Meteo | The weather on the lock screen. It sends the place to about 1 km |

Anything else is something you opened or an extension you installed. Sandboxed
extensions are held to the hosts they list, which Settings shows, with one gap:
WebRTC ([Security model](SECURITY-MODEL.md)).

NetworkManager, which Atmos uses for Wi-Fi, also asks `ping.archlinux.org` now
and then whether the internet works. That is Arch's own setting.
