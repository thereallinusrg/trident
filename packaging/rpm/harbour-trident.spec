# Built by scripts/build-rpm.sh in the Sailfish SDK target. It passes:
#   trident_src      the repository (app/, packaging/, LICENSE)
#   trident_stage    the prepared runtime: backend/ (bundle + node_modules with the aarch64 addons) and node/
#   trident_version  the release version (default 0.0.0)
%define debug_package %{nil}
# The bundled Node and addons are private to this package.
%global __provides_exclude_from ^%{_datadir}/%{name}/.*$

Name:       harbour-trident
Version:    %{?trident_version}%{!?trident_version:0.0.0}
Release:    1
Summary:    Messenger client for Sailfish OS, linked to your phone as a secondary device
License:    AGPL-3.0-only
URL:        https://github.com/thereallinusrg/trident
BuildRequires: pkgconfig(sailfishapp) >= 1.0.2
BuildRequires: pkgconfig(Qt5Core)
BuildRequires: pkgconfig(Qt5Qml)
BuildRequires: pkgconfig(Qt5Quick)
BuildRequires: pkgconfig(Qt5Network)
BuildRequires: pkgconfig(Qt5DBus)
BuildRequires: pkgconfig(Qt5Multimedia)
BuildRequires: pkgconfig(sailfishsecrets)
Requires:   sailfishsilica-qt5 >= 0.10.9
Requires:   sailjail
Requires:   sailfishsecretsdaemon
# The QML imports (package names from the 5.2 target); a missing one would show as a blank page (#70).
Requires:   nemo-qml-plugin-notifications-qt5
Requires:   nemo-qml-plugin-configuration-qt5
Requires:   libkeepalive
Requires:   sailfish-components-pickers-qt5
Requires:   qt5-qtdeclarative-import-multimedia
Requires:   qt5-qtdeclarative-import-sensors
Requires:   qt5-qtdeclarative-import-positioning
Requires:   qr-filter-qml-plugin
# QAudioInput records voice messages through PulseAudio (#37).
Requires:   qt5-qtmultimedia-plugin-audio-pulseaudio

%description
Trident runs a messenger account as a linked secondary device. The app starts a
backend, which runs the AGPL-licensed upstream backend under a bundled Node.

%prep
# Sources are used in place.

%build
%qmake5 %{trident_src}/app/harbour-trident.pro VERSION=%{version}
%make_build
# For %%license: ours, and the notices of upstream's dependencies and of the AAC encoder, which the backend bundle
# contains. Node's LICENSE and the external packages' own stay next to them in %%{_datadir}/%%{name}.
cp %{trident_src}/LICENSE %{trident_stage}/licenses/LICENSE-3RD-PARTY-upstream.txt \
    %{trident_stage}/licenses/LICENSE-aac-encoder.txt .

%install
%qmake5_install
cp -a %{trident_stage}/backend %{trident_stage}/node %{buildroot}%{_datadir}/%{name}/
# Enabled for every user's session; it starts nothing unless the user turned "Start when the phone starts" on (task 44).
mkdir -p %{buildroot}/usr/lib/systemd/user/post-user-session.target.wants
ln -s ../%{name}.service %{buildroot}/usr/lib/systemd/user/post-user-session.target.wants/%{name}.service

# After an update (#128), from Threesea's spec: with background mode the old version would keep running, and its old
# backend with it, until the user quits it. Stop every running Trident (SIGTERM, then KILL after 15 s; the backend
# ends with the app) and call updated() on the session bus of each user who had it running: D-Bus activation starts
# the new version in its sandbox, without a window, and it quits unless background mode is on. Never fails the
# installation.
%posttrans
pids=""
uids=""
for proc in /proc/[0-9]*; do
    case "$(readlink "$proc/exe" 2>/dev/null)" in
        %{_bindir}/%{name}|"%{_bindir}/%{name} (deleted)")
            pids="$pids ${proc#/proc/}"
            uid=$(stat -c %u "$proc" 2>/dev/null) || continue
            case " $uids " in *" $uid "*) ;; *) uids="$uids $uid" ;; esac
            ;;
    esac
done
if [ -n "$pids" ]; then
    kill -TERM $pids 2>/dev/null || :
    alive=""
    for i in $(seq 1 30); do
        alive=""
        for pid in $pids; do [ -d "/proc/$pid" ] && alive="$alive $pid"; done
        [ -z "$alive" ] && break
        sleep 0.5
    done
    [ -n "$alive" ] && kill -KILL $alive 2>/dev/null || :
    for uid in $uids; do
        # Not `id -nu`: busybox's id takes a name, not a uid.
        user=$(stat -c %U "/run/user/$uid" 2>/dev/null) || continue
        bus=/run/user/$uid/dbus/user_bus_socket
        [ -n "$user" ] && [ -S "$bus" ] || continue
        (/usr/sbin/runuser -u "$user" -- env XDG_RUNTIME_DIR=/run/user/$uid DBUS_SESSION_BUS_ADDRESS=unix:path=$bus \
            /usr/bin/gdbus call --session --timeout 60 --dest ch.linusrg.trident --object-path /ch/linusrg/trident \
            --method ch.linusrg.trident.updated >/dev/null 2>&1 &) || :
    done
fi
exit 0

# Removing the app stops it too.
%preun
if [ "$1" = 0 ]; then
    for proc in /proc/[0-9]*; do
        case "$(readlink "$proc/exe" 2>/dev/null)" in
            %{_bindir}/%{name}|"%{_bindir}/%{name} (deleted)")
                kill -TERM "${proc#/proc/}" 2>/dev/null || : ;;
        esac
    done
fi
exit 0

%files
%license LICENSE LICENSE-3RD-PARTY-upstream.txt LICENSE-aac-encoder.txt
%{_bindir}/%{name}
%{_datadir}/%{name}
%{_datadir}/applications/%{name}.desktop
%{_datadir}/lipstick/notificationcategories/%{name}-message*.conf
%{_datadir}/icons/hicolor/*/apps/%{name}.png
/usr/lib/systemd/user/%{name}.service
/usr/lib/systemd/user/post-user-session.target.wants/%{name}.service
