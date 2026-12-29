#!/usr/bin/env bash
set -euo pipefail

UUID="shellfix@maugustoldo"
DOMAIN="shellfix"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_BASE="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
DEST_DIR="$EXT_BASE/$UUID"

usage() {
    cat <<EOF
Uso: ./install.sh [opção]

Opções:
  (sem opção)   Compila schemas e traduções e instala a extensão por cópia (recomendado)
  --link        Instala via link simbólico apontando para esta pasta (desenvolvimento)
  --uninstall   Desativa e remove a extensão instalada
  -h, --help    Mostra esta ajuda
EOF
}

compile_schemas() {
    if command -v glib-compile-schemas >/dev/null 2>&1; then
        echo "Compilando schemas GSettings..."
        glib-compile-schemas "$SRC_DIR/schemas"
    elif [ ! -f "$SRC_DIR/schemas/gschemas.compiled" ]; then
        echo "Erro: glib-compile-schemas não encontrado e schemas/gschemas.compiled não existe." >&2
        echo "Instale o pacote glib2 (ou glib2-devel) e rode novamente." >&2
        exit 1
    fi
}

compile_translations() {
    if [ ! -d "$SRC_DIR/po" ]; then
        return
    fi
    if ! command -v msgfmt >/dev/null 2>&1; then
        echo "Aviso: msgfmt não encontrado; traduções não serão compiladas (usará inglês)." >&2
        return
    fi
    echo "Compilando traduções..."
    for po in "$SRC_DIR/po"/*.po; do
        [ -f "$po" ] || continue
        lang="$(basename "$po" .po)"
        mkdir -p "$SRC_DIR/locale/$lang/LC_MESSAGES"
        msgfmt "$po" -o "$SRC_DIR/locale/$lang/LC_MESSAGES/$DOMAIN.mo"
    done
}

enable_extension() {
    if command -v gnome-extensions >/dev/null 2>&1; then
        if gnome-extensions info "$UUID" >/dev/null 2>&1; then
            gnome-extensions enable "$UUID" && echo "ShellFix ativado!"
            return
        fi
    fi

    cat <<EOF

Instalação concluída em:
  $DEST_DIR

No GNOME com Wayland, encerre a sessão e entre novamente para que o GNOME Shell
reconheça a extensão. Depois, ative o ShellFix pelo Gerenciador de Extensões ou rodando:

  gnome-extensions enable $UUID
EOF
}

uninstall_extension() {
    if command -v gnome-extensions >/dev/null 2>&1; then
        gnome-extensions disable "$UUID" 2>/dev/null || true
    fi

    if [ -L "$DEST_DIR" ] || [ -d "$DEST_DIR" ]; then
        rm -rf "$DEST_DIR"
        echo "ShellFix removido de $DEST_DIR."
    else
        echo "ShellFix não está instalado em $DEST_DIR."
    fi
}

case "${1:-}" in
    -h|--help)
        usage
        exit 0
        ;;
    --uninstall)
        uninstall_extension
        exit 0
        ;;
    --link)
        compile_schemas
        compile_translations
        mkdir -p "$EXT_BASE"
        if [ -d "$DEST_DIR" ] && [ ! -L "$DEST_DIR" ]; then
            rm -rf "$DEST_DIR"
        fi
        ln -sfn "$SRC_DIR" "$DEST_DIR"
        echo "Link simbólico criado em $DEST_DIR -> $SRC_DIR"
        enable_extension
        ;;
    "")
        compile_schemas
        compile_translations
        mkdir -p "$EXT_BASE"
        rm -rf "$DEST_DIR"
        mkdir -p "$DEST_DIR/schemas"
        cp "$SRC_DIR/metadata.json" \
           "$SRC_DIR/extension.js" \
           "$SRC_DIR/mediaEnhancer.js" \
           "$SRC_DIR/shellTweaks.js" \
           "$SRC_DIR/prefs.js" \
           "$SRC_DIR/stylesheet.css" \
           "$SRC_DIR/stylesheet-light.css" \
           "$DEST_DIR/"
        cp "$SRC_DIR/schemas/org.gnome.shell.extensions.shellfix.gschema.xml" \
           "$SRC_DIR/schemas/gschemas.compiled" \
           "$DEST_DIR/schemas/"
        if [ -d "$SRC_DIR/locale" ]; then
            cp -r "$SRC_DIR/locale" "$DEST_DIR/"
        fi
        echo "Arquivos copiados para $DEST_DIR"
        enable_extension
        ;;
    *)
        echo "Opção desconhecida: $1" >&2
        usage
        exit 1
        ;;
esac
