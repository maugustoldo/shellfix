# ShellFix

Extensão leve para o **GNOME Shell 51** que unifica o menu do relógio dentro das **Configurações Rápidas** e reúne ajustes práticos da barra superior, notificações, player de mídia, OSD e tela inicial — tudo configurável ao vivo e 100% reversível ao desativar.

![ShellFix — Menu Rápido unificado](assets/mockup-menu.png)

---

## O que o ShellFix faz

### Menu Rápido unificado
- **Relógio nos ícones de status:** move o relógio e o ponto indicador de notificações para a direita dos ícones das Configurações Rápidas (depois da bateria) e oculta o botão separado do relógio na barra.
- **Notificações integradas no menu:** traz a lista de notificações logo abaixo dos toggles, com cabeçalho discreto (*Notificações* + *Limpar*), rolagem única suave e redirecionamento dos atalhos `Super+V` e `Super+M`.
- **Calendário isolado em páginas no topo do menu:** adiciona um botão de calendário ao lado dos ícones do topo (captura, configurações, bloqueio e energia) que abre um submenu nativo com atalho *Hoje* e duas páginas — **Calendário** (grade do mês) e **Agenda e Clima** (compromissos do dia selecionado e previsão do tempo, quando habilitados).
- **Botões rápidos personalizáveis:** alterne entre botões **Completos** (2 por linha) ou **Compactos** (apenas ícone, 4 por linha) e oculte individualmente os botões que você não usa (*Modo de energia, Luz noturna, Estilo escuro, Não perturbe, Modo avião, Luz do teclado e Rotação automática* — mantendo Wi-Fi e Bluetooth sempre visíveis).
- **Player de mídia MPRIS aprimorado:** adiciona barra de progresso interativa (arraste ou clique para avançar/voltar na faixa) com tempo decorrido e duração total e botões compactos alinhados à esquerda do progresso, liberando toda a largura para o nome da música.

![ShellFix — Modos de exibição e calendário em páginas](assets/mockup-modes.png)

### Barra superior
- **Tamanho personalizado dos ícones:** ajuste os ícones da barra entre `10` e `24 px` (ou volte ao padrão de `16 px`).
- **Limpeza de indicadores:** oculte o indicador de layout do teclado (`en` / `pt`) e/ou o ícone de acessibilidade.

### Notificações e sistema
- **Posição e largura dos avisos de notificação:** escolha entre 6 posições na tela, ajuste a largura em pixels (`240` a `600 px`) e teste o resultado na hora com o botão **Testar aviso**.
- **Posição do indicador OSD (volume/brilho):** escolha entre 7 posições na tela.
- **Clima e eventos:** oculte a previsão do tempo e desative a consulta/marcadores de eventos do calendário.
- **Tela inicial da sessão:** inicie direto na **Área de Trabalho** em vez da **Visão Geral (Atividades)**.
- **Aviso “A janela está pronta”:** escolha entre focar a janela automaticamente, apenas ocultar o aviso ou manter o padrão do GNOME.

---

## Requisitos

- **GNOME Shell 51** (testado no GNOME Shell 51.2 / Fedora Silverblue com Wayland).
- `git` e `glib-compile-schemas` (já incluídos por padrão na maioria das distribuições com GNOME).
- Compatível com **Dash to Panel** (incluindo múltiplos monitores) e **Top Bar Organizer Plus**.

> **Dica:** se você usa a extensão *Just Perfection*, desative-a antes de usar as opções de banner, OSD, tela inicial ou atenção de janela do ShellFix para evitar conflito entre as duas extensões.

---

## Instalação

### Opção 1 — Instalação rápida (recomendada)

Abra o terminal e execute:

```bash
git clone https://github.com/maugustoldo/shellfix.git
cd shellfix
chmod +x install.sh
./install.sh
```

> **Usando Wayland (padrão no GNOME 51)?**
> O GNOME Shell no Wayland só detecta extensões recém-instaladas após iniciar uma nova sessão.
> 1. **Encerre a sessão** (logout) e entre novamente.
> 2. Ative o **ShellFix** pelo aplicativo **Gerenciador de Extensões** (Extension Manager) ou rodando:
>    ```bash
>    gnome-extensions enable shellfix@maugustoldo
>    ```

---

### Opção 2 — Instalação em modo desenvolvimento (link simbólico)

Se você pretende editar o código e testar alterações direto da pasta clonada:

```bash
git clone https://github.com/maugustoldo/shellfix.git
cd shellfix
chmod +x install.sh
./install.sh --link
```

Encerre a sessão, entre novamente e ative a extensão.

---

### Opção 3 — Instalação manual (sem usar o script)

1. Clone o repositório e compile o schema e a tradução:
   ```bash
   git clone https://github.com/maugustoldo/shellfix.git
   cd shellfix
   glib-compile-schemas schemas/
   mkdir -p locale/pt_BR/LC_MESSAGES
   msgfmt po/pt_BR.po -o locale/pt_BR/LC_MESSAGES/shellfix.mo
   ```
2. Copie os arquivos para a pasta de extensões do usuário:
   ```bash
   mkdir -p ~/.local/share/gnome-shell/extensions/shellfix@maugustoldo/schemas
   cp metadata.json extension.js mediaEnhancer.js shellTweaks.js prefs.js stylesheet.css stylesheet-light.css \
      ~/.local/share/gnome-shell/extensions/shellfix@maugustoldo/
   cp schemas/org.gnome.shell.extensions.shellfix.gschema.xml \
      schemas/gschemas.compiled \
      ~/.local/share/gnome-shell/extensions/shellfix@maugustoldo/schemas/
   cp -r locale ~/.local/share/gnome-shell/extensions/shellfix@maugustoldo/
   ```
3. Encerre a sessão, entre novamente e ative a extensão:
   ```bash
   gnome-extensions enable shellfix@maugustoldo
   ```

---

## Como configurar

Abra as preferências pelo ícone de engrenagem no **Gerenciador de Extensões** ou pelo terminal:

```bash
gnome-extensions prefs shellfix@maugustoldo
```

Todas as configurações são aplicadas **em tempo real** (exceto *Tela inicial ao entrar no sistema*, que passa a valer no próximo login).

![ShellFix — Preferências ao vivo](assets/mockup-prefs.png)

---

## Como atualizar

Dentro da pasta `shellfix` que você clonou:

```bash
git pull
./install.sh
```

Depois, encerre a sessão e entre novamente para o GNOME Shell recarregar os módulos JavaScript atualizados.

---

## Como desinstalar

```bash
./install.sh --uninstall
```

Ou manualmente:

```bash
gnome-extensions disable shellfix@maugustoldo
rm -rf ~/.local/share/gnome-shell/extensions/shellfix@maugustoldo
```

Ao desativar, o ShellFix devolve o relógio, o calendário, as notificações, os toggles, o OSD e os banners exatamente ao estado padrão do GNOME.

---

## Depuração e logs

Para acompanhar possíveis avisos ou erros da extensão no GNOME Shell:

```bash
journalctl _COMM=gnome-shell -n 50 --no-pager | grep -i -E "shellfix|qsu|error"
```

---

## Empacotar para o extensions.gnome.org

```bash
./pack.sh
```

Gera o arquivo `shellfix@maugustoldo.shell-extension.zip` pronto para upload no GNOME Extensions Store.

---

## Licença

Distribuído sob a licença **GNU GPL v3.0**. Veja o arquivo [LICENSE](LICENSE) para detalhes.
