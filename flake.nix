{
  description = "Trident dev shell. Tool versions are read from the upstream threema-desktop subtree.";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    rust-overlay = {
      url = "github:oxalica/rust-overlay";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    { nixpkgs, rust-overlay, ... }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs {
        inherit system;
        overlays = [ rust-overlay.overlays.default ];
      };
      lib = pkgs.lib;

      up = ./upstream/threema-desktop;
      libthreema = up + "/packages/libthreema-wasm/libs/libthreema";

      # Versions, all read from upstream.
      nodeVersion = lib.trim (builtins.readFile (up + "/.nvmrc"));
      wasmBindgenVersion =
        (lib.findFirst (p: p.name == "wasm-bindgen") (throw "wasm-bindgen not in libthreema Cargo.lock")
          (builtins.fromTOML (builtins.readFile (libthreema + "/Cargo.lock"))).package
        ).version;
      # Upstream pins binaryen only in its devcontainer script.
      binaryenVersion = lib.pipe (up + "/.devcontainer/start.sh") [
        builtins.readFile
        (lib.splitString "\n")
        (map (builtins.match ''_BINARYEN_VERSION="([0-9]+)".*''))
        (lib.findFirst (m: m != null) (throw "_BINARYEN_VERSION not found in .devcontainer/start.sh"))
        builtins.head
      ];
      protocVersion = (builtins.fromJSON (builtins.readFile (up + "/packages/protocol/package.json"))).pins.protoc;

      # Hashes for the binaries nixpkgs doesn't carry at the exact version.
      # After an upstream bump: nix store prefetch-file <url>, add the hash here.
      hashes = {
        node."24.22.1" = "sha256-bBcqmrZxj3uAH7WnvUhq8u5eMnWAhqBLhPzOKqdwleY=";
        node."22.17.0" = "sha256-MlwPEmHgxhvK42mhJ0Ao6c+3q3lJwFUSxbHmMPfoDhI=";
        binaryen."124" = "sha256-ApDDd5/t9ZK42g3tMDL/VcQaK3v6LWv3t7rG8ObiiWM=";
        protoc."35.1" = "sha256-8CHfXvnjXZa5PZM7dXXvWaB0djjaS8hi2lPQLh450Lc=";
      };
      hashFor =
        kind: version:
        hashes.${kind}.${version}
          or (throw "flake.nix: no hash for ${kind} ${version}. Prefetch it and add it to `hashes`.");

      node = pkgs.stdenv.mkDerivation {
        pname = "nodejs-bin";
        version = nodeVersion;
        src = pkgs.fetchurl {
          url = "https://nodejs.org/dist/v${nodeVersion}/node-v${nodeVersion}-linux-x64.tar.xz";
          hash = hashFor "node" nodeVersion;
        };
        nativeBuildInputs = [ pkgs.patchelf ];
        dontStrip = true;
        dontPatchELF = true;
        # Not autoPatchelfHook: patchelf 0.19 corrupts this binary (segfault) when the
        # interpreter is set before the rpath. Rpath first works.
        installPhase = ''
          cp -r . $out
          patchelf --set-rpath ${pkgs.stdenv.cc.cc.lib}/lib $out/bin/node
          patchelf --set-interpreter ${pkgs.stdenv.cc.bintools.dynamicLinker} $out/bin/node
        '';
      };

      binaryen = pkgs.stdenv.mkDerivation {
        pname = "binaryen-bin";
        version = binaryenVersion;
        src = pkgs.fetchurl {
          url = "https://github.com/WebAssembly/binaryen/releases/download/version_${binaryenVersion}/binaryen-version_${binaryenVersion}-x86_64-linux.tar.gz";
          hash = hashFor "binaryen" binaryenVersion;
        };
        nativeBuildInputs = [ pkgs.autoPatchelfHook ];
        buildInputs = [ pkgs.stdenv.cc.cc.lib ];
        installPhase = "cp -r . $out";
      };

      protoc = pkgs.stdenv.mkDerivation {
        pname = "protoc-bin";
        version = protocVersion;
        src = pkgs.fetchzip {
          url = "https://github.com/protocolbuffers/protobuf/releases/download/v${protocVersion}/protoc-${protocVersion}-linux-x86_64.zip";
          hash = hashFor "protoc" protocVersion;
          stripRoot = false;
        };
        nativeBuildInputs = [ pkgs.autoPatchelfHook ];
        installPhase = "cp -r . $out";
      };

      wasmBindgenAttr = "wasm-bindgen-cli_" + lib.replaceStrings [ "." ] [ "_" ] wasmBindgenVersion;
      wasm-bindgen =
        pkgs.${wasmBindgenAttr} or (throw "nixpkgs has no ${wasmBindgenAttr}. Run `nix flake update nixpkgs`.");

      # Reads channel and targets (wasm32-unknown-unknown) from upstream's file.
      rust = pkgs.rust-bin.fromRustupToolchainFile (libthreema + "/rust-toolchain.toml");
    in
    {
      devShells.${system}.default = pkgs.mkShell {
        packages = [
          node
          rust
          wasm-bindgen
          binaryen
          protoc
        ];
        shellHook = ''
          # pnpm via corepack. The version comes from packageManager in build/package.json.
          export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
          mkdir -p "$PWD/.devshell/bin"
          corepack enable --install-directory "$PWD/.devshell/bin" pnpm
          export PATH="$PWD/.devshell/bin:$PATH"
        '';
      };
    };
}
