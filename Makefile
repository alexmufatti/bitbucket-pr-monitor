NAME    := bitbucket-pr-monitor
VERSION := $(shell node -p "require('./manifest.json').version")
DIST    := dist
ZIP     := $(DIST)/$(NAME)-v$(VERSION).zip

SOURCES := manifest.json \
           background.js \
           popup.html popup.css popup.js \
           options.html options.css options.js

.PHONY: pack clean help

## Create the zip ready for Chrome Web Store or manual installation
pack: $(DIST)
	@rm -f $(ZIP)
	@zip -j $(ZIP) $(SOURCES)
	@echo "✓  Pacchetto creato: $(ZIP)"
	@echo "   Dimensione: $$(du -sh $(ZIP) | cut -f1)"

## Remove the dist/ folder
clean:
	@rm -rf $(DIST)
	@echo "✓  Cartella dist/ rimossa"

## Bump patch version (1.0.0 → 1.0.1) and package
bump-patch:
	@node -e " \
	  const fs = require('fs'); \
	  const m = JSON.parse(fs.readFileSync('manifest.json','utf8')); \
	  const [maj,min,pat] = m.version.split('.').map(Number); \
	  m.version = maj+'.'+min+'.'+(pat+1); \
	  fs.writeFileSync('manifest.json', JSON.stringify(m, null, 2)+'\n'); \
	  console.log('Versione →', m.version); \
	"
	@$(MAKE) pack

## Bump minor version (1.0.x → 1.1.0) and package
bump-minor:
	@node -e " \
	  const fs = require('fs'); \
	  const m = JSON.parse(fs.readFileSync('manifest.json','utf8')); \
	  const [maj,min] = m.version.split('.').map(Number); \
	  m.version = maj+'.'+(min+1)+'.0'; \
	  fs.writeFileSync('manifest.json', JSON.stringify(m, null, 2)+'\n'); \
	  console.log('Versione →', m.version); \
	"
	@$(MAKE) pack

$(DIST):
	@mkdir -p $(DIST)

help:
	@echo ""
	@echo "  make pack        — create dist/$(NAME)-v<version>.zip"
	@echo "  make clean       — remove dist/"
	@echo "  make bump-patch  — bump patch (x.x.N) and package"
	@echo "  make bump-minor  — bump minor (x.N.0) and package"
	@echo ""
