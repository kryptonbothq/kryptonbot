Pod::Spec.new do |s|
  s.name           = 'KryptonFileDrop'
  s.version        = '0.1.0'
  s.summary        = 'Image paste into the Krypton chat composer'
  s.description    = 'Lets the composer text input accept images from the system pasteboard.'
  s.author         = 'Krypton'
  s.homepage       = 'https://krypton.bot'
  s.license        = { :type => 'UNLICENSED' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
end
