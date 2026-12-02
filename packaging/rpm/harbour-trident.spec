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
Requires:   sailfishsilica-qt5 >= 0.10.9
Requires:   sailjail

%description
Trident runs a messenger account as a linked secondary device. The app talks to a
backend service, which runs the AGPL-licensed upstream backend under a bundled Node.

%prep
# Sources are used in place.

%build
%qmake5 %{trident_src}/app/harbour-trident.pro
%make_build

%install
%qmake5_install
cp -a %{trident_stage}/backend %{trident_stage}/node %{buildroot}%{_datadir}/%{name}/
install -m 644 %{trident_src}/LICENSE %{buildroot}%{_datadir}/%{name}/LICENSE
install -D -m 644 %{trident_src}/packaging/systemd/harbour-trident-backend.service \
    %{buildroot}/usr/lib/systemd/user/harbour-trident-backend.service
mkdir -p %{buildroot}/usr/lib/systemd/user/user-session.target.wants
ln -s ../harbour-trident-backend.service \
    %{buildroot}/usr/lib/systemd/user/user-session.target.wants/harbour-trident-backend.service

%post
systemctl-user daemon-reload || :
systemctl-user try-restart harbour-trident-backend.service || :

%preun
if [ "$1" -eq 0 ]; then
    systemctl-user stop harbour-trident-backend.service || :
fi

%postun
systemctl-user daemon-reload || :

%files
%{_bindir}/%{name}
%{_datadir}/%{name}
%{_datadir}/applications/%{name}.desktop
%{_datadir}/icons/hicolor/*/apps/%{name}.png
/usr/lib/systemd/user/harbour-trident-backend.service
/usr/lib/systemd/user/user-session.target.wants/harbour-trident-backend.service
