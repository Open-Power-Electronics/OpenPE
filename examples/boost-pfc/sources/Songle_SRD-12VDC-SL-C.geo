// OpenPE contributors 2026 | CERN-OHL-S-2.0 | Songle_SRD-12VDC-SL-C fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Box(1) = {-0.55,-0.2,-3,1.1,0.4,3};
Box(2) = {13.65,5.8,-3,1.1,0.4,3};
Box(3) = {13.65,-6.2,-3,1.1,0.4,3};
Cylinder(4) = {2,-6,-3,0,0,3,0.3};
Cylinder(5) = {2,6,-3,0,0,3,0.3};
Box(6) = {-1.6,-7.8,0,19.2,15.6,0.8};
Box(7) = {-1.6,-7.8,0.8,19.2,15.6,14.6};
Box(8) = {-1.35,-7.55,15.4,18.7,15.1,0.4};
Cylinder(9) = {0,0,15.8,0,0,0.01,0.5};
Save "enclosure.step";
