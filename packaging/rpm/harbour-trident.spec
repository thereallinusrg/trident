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
Requires:   sailfish-components-pickers-qt5
Requires:   qt5-qtdeclarative-import-multimedia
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

%files
%license LICENSE LICENSE-3RD-PARTY-upstream.txt LICENSE-aac-encoder.txt
%{_bindir}/%{name}
%{_datadir}/%{name}
%{_datadir}/applications/%{name}.desktop
%{_datadir}/lipstick/notificationcategories/%{name}-message*.conf
%{_datadir}/icons/hicolor/*/apps/%{name}.png
/usr/lib/systemd/user/%{name}.service
/usr/lib/systemd/user/post-user-session.target.wants/%{name}.service
