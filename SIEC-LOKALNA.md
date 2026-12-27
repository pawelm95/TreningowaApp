# Uruchomienie w sieci lokalnej (Windows)

1. Rozpakuj paczkę (NIE nadpisuj folderu `data`, jeśli masz już bazę) i kliknij dwukrotnie `start-lokalnie.bat`.
2. W oknie zobaczysz adresy, np. `http://192.168.0.15:3000`. Ten z `192.168...` (lub `10...`) wpisz w przeglądarce telefonu podłączonego do tego samego Wi-Fi.
3. Przy pierwszym starcie Windows zapyta o dostęp do sieci dla Node.js: zaznacz **Sieci prywatne** i zezwól.
   Jeśli telefon się nie łączy, w PowerShellu jako administrator:
   `New-NetFirewallRule -DisplayName "Trening 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private`
4. Hasło admina przy pierwszym starcie z pustą bazą: ustaw w PowerShellu `$env:ADMIN_PASSWORD="..."` przed `node server.js`
   (bez tego hasło tymczasowe wypisze się w oknie).

Uwagi:
- Przez zwykłe http (bez HTTPS) aplikacja działa, ale telefon nie zainstaluje jej jako PWA ani nie zapisze offline (to wymaga HTTPS).
  Do instalacji na ekranie głównym użyj Cloudflare Tunnel lub hostingu z HTTPS.
- Adres IP komputera może się zmienić po restarcie routera; ustaw w routerze stały adres (rezerwacja DHCP).
- Kopia bazy: `node server.js --backup`.
