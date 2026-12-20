#!/bin/bash
set -e

# =====================================================================
# Pala — Modern All-in-One Telepito es Komponens Kezelo Linux & macOS
# Hasznalat:
#   Interaktiv: curl -fsSL https://raw.githubusercontent.com/CsPS0/pala/main/install.sh | bash
#   Flagek:     curl -fsSL https://raw.githubusercontent.com/CsPS0/pala/main/install.sh | bash -s -- --all
#               curl -fsSL https://raw.githubusercontent.com/CsPS0/pala/main/install.sh | bash -s -- --cli
#   Az asztali alkalmazas (app/) mar nem kap kiadast, ezert ez a telepito
#   csak a terminalos alkalmazast telepiti.
# =====================================================================

REPO="CsPS0/pala"
USER_BIN="$HOME/.local/bin"
FAILED=0
mkdir -p "$USER_BIN"

# Reconnect stdin to controlling terminal if piped via curl | bash
if [ ! -t 0 ] && [ -e /dev/tty ]; then
    exec < /dev/tty
fi

# Detect OS & Arch
OS="$(uname -s)"
ARCH="$(uname -m)"

if [ "$OS" != "Linux" ] && [ "$OS" != "Darwin" ]; then
    echo "Hiba: Ez a telepito csak Linux es macOS rendszereken futtathato."
    exit 1
fi

# Checks a downloaded file against the release's SHA256SUMS. Older releases
# have no SHA256SUMS, which only warns; a mismatch fails.
verify_download() {
    FILE="$1"
    NAME="$2"
    if ! SUMS="$(curl -fsSL "https://github.com/$REPO/releases/latest/download/SHA256SUMS" 2>/dev/null)"; then
        echo "    [!] Ehhez a kiadashoz nincs SHA256SUMS, a letoltes nem ellenorizheto."
        return 0
    fi
    EXPECTED="$(echo "$SUMS" | awk -v n="$NAME" '$2 == n || $2 == "*" n { print $1; exit }')"
    if command -v sha256sum >/dev/null 2>&1; then
        ACTUAL="$(sha256sum "$FILE" | awk '{print $1}')"
    else
        ACTUAL="$(shasum -a 256 "$FILE" | awk '{print $1}')"
    fi
    if [ -z "$EXPECTED" ] || [ "$EXPECTED" != "$ACTUAL" ]; then
        echo "    [HIBA] Az ellenorzo osszeg nem egyezik ($NAME), a fajlt nem telepitem."
        return 1
    fi
    echo "    [OK] Ellenorzo osszeg rendben: $NAME"
}

# Default component selections
INSTALL_CLI=1
DO_ADD_TO_PATH=1
CUSTOM_FLAGS=0

# Parse CLI flags
for arg in "$@"; do
    case $arg in
        --all|--cli|--tui)
            INSTALL_CLI=1
            DO_ADD_TO_PATH=1
            CUSTOM_FLAGS=1
            shift
            ;;
        --desktop|--gui)
            echo "Az asztali alkalmazas mar nem kap kiadast, ezert nem telepitheto innen."
            echo "A forraskodja az app/ mappaban van: https://github.com/$REPO"
            exit 1
            ;;
        --help|-h)
            echo "Hasznalat: install.sh [--all | --cli]"
            exit 0
            ;;
    esac
done

echo "============================================================="
echo " Pala — Telepito es Komponens Kezelo ($OS $ARCH)"
echo "============================================================="

# Interactive terminal checkbox wizard if running in an interactive terminal without flags
if [ "$CUSTOM_FLAGS" -eq 0 ] && [ -t 0 ]; then
    labels=(
        "Pala CLI / TUI (Terminalos parancssori kliens)"
        "Hozzaadas a PATH kornyezeti valtozohoz"
    )
    selected=(1 1)
    cursor=0
    count=${#labels[@]}

    tput civis 2>/dev/null || true

    cleanup_menu() {
        tput cnorm 2>/dev/null || true
        echo ""
    }
    trap cleanup_menu EXIT INT TERM

    render_menu() {
        for ((i=0; i<count+3; i++)); do
            tput cuu1 2>/dev/null || true
            tput el 2>/dev/null || true
        done

        echo -e "\033[1;36mPala Telepito Varazslo — Komponensek kivalasztasa\033[0m"
        echo -e "\033[90mHasznalat: Nyilak [Fel/Le], [SZOKOZ] kijeloles, [ENTER] megerosites\033[0m"
        echo -e "\033[90m-------------------------------------------------------------\033[0m"

        for ((i=0; i<count; i++)); do
            if [ "${selected[$i]}" -eq 1 ]; then
                box="[*]"
            else
                box="[ ]"
            fi

            if [ "$i" -eq "$cursor" ]; then
                echo -e "\033[1;33m > $box ${labels[$i]}\033[0m"
            else
                echo -e "\033[0m   $box \033[90m${labels[$i]}\033[0m"
            fi
        done
    }

    for ((i=0; i<count+3; i++)); do echo ""; done

    while true; do
        render_menu
        IFS= read -rsn1 key
        if [ "$key" = $'\x1b' ]; then
            read -rsn2 -t 0.1 seq
            if [ "$seq" = "[A" ]; then
                if [ "$cursor" -gt 0 ]; then ((cursor--)); else cursor=$((count - 1)); fi
            elif [ "$seq" = "[B" ]; then
                if [ "$cursor" -lt $((count - 1)) ]; then ((cursor++)); else cursor=0; fi
            fi
        elif [ "$key" = " " ]; then
            if [ "${selected[$cursor]}" -eq 1 ]; then
                selected[$cursor]=0
            else
                selected[$cursor]=1
            fi
        elif [ "$key" = "" ]; then
            break
        elif [ "$key" = "q" ] || [ "$key" = "Q" ]; then
            echo -e "\nTelepites megszakitva."
            exit 0
        fi
    done

    cleanup_menu
    trap - EXIT INT TERM

    INSTALL_CLI=${selected[0]}
    DO_ADD_TO_PATH=${selected[1]}
fi

if [ "$INSTALL_CLI" -eq 0 ]; then
    echo "Nem valasztottal ki egyetlen komponenst sem a telepiteshez. Kilepes."
    exit 0
fi

# Resolve latest release
echo "Legfrissebb kiadas lekerdezese..."
LATEST_TAG=$(curl -s "https://api.github.com/repos/$REPO/releases/latest" | grep '"tag_name":' | head -n 1 | sed -E 's/.*"([^"]+)".*/\1/')
if [ -z "$LATEST_TAG" ]; then
    LATEST_TAG="latest"
fi
echo "Telepitendo kiadas: $LATEST_TAG"
echo ""

# Helper to add directory to PATH
add_to_shell_path() {
    if [[ ":$PATH:" != *":$USER_BIN:"* ]]; then
        echo "A $USER_BIN hozzaadasa a PATH kornyezeti valtozohoz..."
        if [ -n "$ZSH_VERSION" ] || [ -f "$HOME/.zshrc" ]; then
            echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.zshrc"
        fi
        if [ -f "$HOME/.bashrc" ]; then
            echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.bashrc"
        fi
        if [ -f "$HOME/.profile" ]; then
            echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.profile"
        fi
        export PATH="$USER_BIN:$PATH"
        echo "    [OK] PATH frissitve: $USER_BIN"
    fi
}

# CLI Installation
if [ "$INSTALL_CLI" -eq 1 ]; then
    echo "[+] Pala CLI / TUI telepitese..."
    if [ "$OS" = "Linux" ]; then
        CLI_ASSET="pala-linux"
    else
        CLI_ASSET="pala-macos"
    fi

    CLI_URL="https://github.com/$REPO/releases/latest/download/$CLI_ASSET"
    TMP_CLI="$(mktemp)"
    
    echo "    Letoltes: $CLI_URL"
    if curl -fsSL -o "$TMP_CLI" "$CLI_URL" && verify_download "$TMP_CLI" "$CLI_ASSET"; then
        chmod +x "$TMP_CLI"
        
        TARGET_BIN="$USER_BIN/pala"
        mv "$TMP_CLI" "$TARGET_BIN"
        echo "    [OK] Pala CLI sikeresen telepitve ide: $TARGET_BIN"
    else
        echo "    [HIBA] A CLI binaris letoltese vagy ellenorzese sikertelen."
        rm -f "$TMP_CLI"
        FAILED=$((FAILED + 1))
    fi

    if [ "$DO_ADD_TO_PATH" -eq 1 ]; then
        add_to_shell_path
    fi
fi

echo ""
if [ "$FAILED" -gt 0 ]; then
    echo "============================================================="
    echo " A telepites reszben sikertelen: $FAILED osszetevo nem telepult."
    echo " Ellenorizd az internetkapcsolatot, es futtasd ujra a telepitot."
    echo "============================================================="
    exit 1
fi
echo "============================================================="
echo " A telepites es beallitas sikeresen befejezodott!"
echo " Inditas: "
if [ "$INSTALL_CLI" -eq 1 ]; then
    echo "   - Terminalban:       pala"
fi
echo "============================================================="
