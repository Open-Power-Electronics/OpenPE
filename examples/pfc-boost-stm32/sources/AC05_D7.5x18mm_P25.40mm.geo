// OpenPE contributors 2026 | CERN-OHL-S-2.0 | AC05_D7.5x18mm_P25.40mm fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Cylinder(1) = {0,0,-3.3,0,0,7.65,0.4};
Cylinder(2) = {25.4,0,-3.3,0,0,7.65,0.4};
Cylinder(3) = {0,0,4.35,3.7,0,0,0.4};
Cylinder(4) = {21.7,0,4.35,3.7,0,0,0.4};
Cylinder(5) = {3.7,0,4.35,18,0,0,3.75};
Cylinder(6) = {5.6,0,4.35,0.9,0,0,3.76};
Cylinder(7) = {7.45,0,4.35,0.9,0,0,3.76};
Cylinder(8) = {9.3,0,4.35,0.9,0,0,3.76};
Cylinder(9) = {18.4,0,4.35,0.9,0,0,3.76};
Save "enclosure.step";
