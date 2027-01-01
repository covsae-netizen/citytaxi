{ pkgs }: {
  deps = [
    pkgs.nodejs_22
    pkgs.nodePackages.typescript
    pkgs.python3
    pkgs.gcc
    pkgs.gnumake
  ];
}
