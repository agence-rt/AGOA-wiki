; Dossier d'installation par défaut : C:\AGOA\wiki, comme les autres programmes AGOA.
!macro preInit
  ReadRegStr $R9 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $R9 == ""
    WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "C:\AGOA\wiki"
  ${EndIf}
!macroend
