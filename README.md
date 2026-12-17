# Quick Settings Unified (GNOME Shell 51)

Extensão do GNOME Shell 51 que unifica o menu do relógio (`dateMenu`) dentro das Configurações Rápidas (`quickSettings`):

- Move o relógio + indicador de notificações para a direita dos ícones das Configurações Rápidas (depois da bateria).
- Oculta o botão original do relógio na barra (sem destruir o ator, mantendo compatibilidade com Dash to Panel, Top Bar Organizer Plus e Just Perfection).
- Adiciona a data atual, a grade do calendário e a lista de notificações (com controles de mídia) logo abaixo dos toggles das Configurações Rápidas.
- Envolve o menu em rolagem vertical suave limitada à altura do monitor.
- Redireciona `Super+V` e `Super+M` para o menu unificado.
- Reverte tudo ao estado original ao desativar.

## Instalação local (symlink)

```bash
ln -s ~/Projetos/quick-settings-unified ~/.local/share/gnome-shell/extensions/quick-settings-unified@maugustoldo
gnome-extensions enable quick-settings-unified@maugustoldo
```

## Logs / Depuração

```bash
journalctl /usr/bin/gnome-shell -f | grep -i -E "quick-settings-unified|qsu"
```
