; Files the app writes into its own folder, which the uninstaller does not know of: KataGo's logs and GPU
; tuning (logDir and homeDataDir in katago.cfg; KataGo runs from $INSTDIR\katago), and the commentary model,
; downloaded into $INSTDIR\models (models_dir in src/lib.rs; the file name is MODEL_FILE in src/app/model.ts).
; An update keeps all of them. Uninstalling drops the logs; the tuning and the model, like the rest of the
; app's data, go only when "delete app data" is ticked, and only our own files: the folder may hold others.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    RMDir /r "$INSTDIR\katago\logs"
    ${If} $DeleteAppDataCheckboxState = 1
      RMDir /r "$INSTDIR\katago\KataGoData"
      Delete "$INSTDIR\models\echogo_4b-Q5_K_M.gguf"
      Delete "$INSTDIR\models\echogo_4b-Q5_K_M.gguf.part"
    ${EndIf}
    RMDir "$INSTDIR\katago"
    RMDir "$INSTDIR\models"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
