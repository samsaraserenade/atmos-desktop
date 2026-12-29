# What Atmos connects to

Atmos has no telemetry, analytics or accounts. The only place it connects to
without you asking is GitHub, once at boot and twice a day, to see if there's
a newer Atmos or newer extensions. Nothing is downloaded until you press Update.

Anything else is something you opened or an extension you installed. Sandboxed
extensions are held to the hosts they list, which Settings shows
([Security model](SECURITY-MODEL.md)).

NetworkManager, which Atmos uses for Wi-Fi, also asks `ping.archlinux.org` now
and then whether the internet works. That is Arch's own setting.
