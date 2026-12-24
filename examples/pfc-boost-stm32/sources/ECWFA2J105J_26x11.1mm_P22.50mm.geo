// OpenPE contributors 2026 | CERN-OHL-S-2.0 | ECWFA2J105J_26x11.1mm_P22.50mm fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Cylinder(1) = {0,0,-3.3,0,0,3.55,0.4};
Cylinder(2) = {22.5,0,-3.3,0,0,3.55,0.4};
Box(3) = {-1.75,-5.55,0.25,26,11.1,15.65};
Box(4) = {-1.48,-5.28,15.9,25.46,10.56,0.3};
Box(5) = {0.45,-3.9,16.2,0.38,7.8,0.015};
Box(6) = {1.35,-3.9,16.2,0.38,7.8,0.015};
Save "enclosure.step";
