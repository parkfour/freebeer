# Scale firmware for over-the-air updates

**Manager Settings → Keg Scales → OTA** tells each scale to download new
firmware from the taproom server. The server sends it the file in this
folder, `esp32-scale.bin`, so put the build of
`hardware/esp32-scale/esp32-scale.ino` here first:

1. In the Arduino IDE, open `hardware/esp32-scale/esp32-scale.ino` and
   raise `FIRMWARE_VERSION` so the Keg Scales screen shows the update took.
2. **Sketch → Export Compiled Binary.** It writes a `build/` folder next
   to the sketch.
3. Copy the `esp32-scale.ino.bin` from it (not the `bootloader` or
   `partitions` files) to this folder as `esp32-scale.bin`.
4. On the taproom server, rebuild so the file goes into the image:
   `scripts/start-stack.sh --build`.

Built `.bin` files are kept out of git (see `.gitignore`).
