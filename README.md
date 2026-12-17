# ShellFix (GNOME Shell 51)

Extensão leve para o GNOME Shell 51 que unifica o menu do relógio dentro das Configurações Rápidas e reúne ajustes essenciais de barra, notificações, OSD e inicialização em um só lugar.

## Principais recursos
- **Menu Rápido unificado:** relógio + ponto indicador de notificações à direita da bateria; data centralizada e calendário expansível; notificações com botão limpar em ícone de vassoura (só quando há notificações) e player de mídia MPRIS com barra de progresso interativa.
- **Toggles personalizáveis:** modo compacto (apenas ícone, 4 por linha) ou completo (2 por linha), além de ocultar individualmente Modo de energia, Luz noturna, Estilo escuro, Não perturbe, Modo avião, Luz do teclado e Rotação automática (mantendo Wi-Fi e Bluetooth).
- **Barra superior:** ajuste de tamanho dos ícones (10–24 px) e ocultação dos indicadores de idioma do teclado (`en`/`pt`) e acessibilidade.
- **Notificações e sistema:** posição e largura personalizada dos banners de notificação (com botão de teste ao vivo), posição do OSD de volume/brilho, desativação de clima/eventos, início direto na Área de Trabalho e controle do aviso *"A janela está pronta"*.

## Instalação local (symlink)
```bash
glib-compile-schemas ~/Projetos/quick-settings-unified/schemas/
ln -sfn ~/Projetos/quick-settings-unified ~/.local/share/gnome-shell/extensions/quick-settings-unified@maugustoldo
gnome-extensions enable quick-settings-unified@maugustoldo
```

## Abrir configurações
```bash
gnome-extensions prefs quick-settings-unified@maugustoldo
```
